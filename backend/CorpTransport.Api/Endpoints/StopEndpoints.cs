using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Xml.Linq;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record StopRequest(
    string Name, string? Description, int? TypesMask, string? ShapeType,
    double? Lat, double? Lon, double? RadiusMeters, string? PolygonGeoJson, long? DepotId = null);

public record BulkIdsRequest(long[] Ids);
public record StopImportElement(
    string Name, string? Description, string ShapeType, double Lat, double Lon,
    double? RadiusMeters, string? PolygonGeoJson);
public record StopImportConfirmRequest(long DepotId, List<StopImportElement> Elements, int TypesMask);

public static class StopEndpoints
{
    public static void MapStopEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/stops").RequireAuthorization();
        g.MapGet("", List);
        g.MapGet("/{id:long}", Get);
        g.MapPost("", Create);
        g.MapPut("/{id:long}", Update);
        g.MapDelete("/{id:long}", Delete);
        g.MapPost("/bulk-delete", BulkDelete);
        g.MapPost("/import", ImportPreview).DisableAntiforgery();
        g.MapPost("/import/confirm", ImportConfirm);
        g.MapGet("/export/kml", ExportKml);
    }

    private static async Task<Dictionary<long, (int Count, List<string> Numbers)>> RouteMembership(AppDbContext db, long depotId)
    {
        var rows = await db.RouteStops.AsNoTracking()
            .Where(rs => rs.Route!.DepotId == depotId && !rs.Route.IsDeleted && !rs.Stop!.IsDeleted)
            .Select(rs => new { rs.StopId, rs.Route!.Number }).ToListAsync();
        return rows.GroupBy(x => x.StopId)
            .ToDictionary(g => g.Key, g => (g.Select(x => x.Number).Distinct().Count(), g.Select(x => x.Number).Distinct().ToList()));
    }

    private static async Task<IResult> List(long depotId, string? search, int? type, int? page, int? pageSize, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(depotId, p => p.RoutesView || p.StopsCreate || p.StopsEdit || p.IsAdmin);
        var q = db.Stops.AsNoTracking().Where(s => s.DepotId == depotId && !s.IsDeleted);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            q = q.Where(s => s.Name.ToLower().Contains(term) || (s.Description != null && s.Description.ToLower().Contains(term)));
        }
        if (type is int t)
            q = t == 0 ? q.Where(s => s.TypesMask == 0) : q.Where(s => (s.TypesMask & TransportTypes.Bit(t)) != 0);

        var total = await q.CountAsync();
        var pageNumber = Math.Max(1, page ?? 1);
        var size = Math.Clamp(pageSize ?? 100, 1, 1000);
        var stops = await q.OrderBy(s => s.Name).Skip((pageNumber - 1) * size).Take(size).ToListAsync();
        var membership = await RouteMembership(db, depotId);
        var items = stops.Select(s =>
        {
            var m = membership.GetValueOrDefault(s.Id);
            return new StopDto(s.Id, s.Name, s.Description, s.TypesMask, s.ShapeType, s.Lat, s.Lon, s.RadiusMeters,
                s.PolygonGeoJson, m.Count, m.Numbers);
        }).ToList();
        return Results.Ok(new PagedResult<StopDto>(items, total, pageNumber, size));
    }

    private static async Task<IResult> Get(long id, AppDbContext db, RequestUser ru)
    {
        var s = await db.Stops.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && !x.IsDeleted);
        if (s is null) return Results.NotFound();
        await ru.RequireDepotAsync(s.DepotId);
        var membership = await RouteMembership(db, s.DepotId);
        var m = membership.GetValueOrDefault(id);
        return Results.Ok(new StopDto(s.Id, s.Name, s.Description, s.TypesMask, s.ShapeType, s.Lat, s.Lon, s.RadiusMeters, s.PolygonGeoJson, m.Count, m.Numbers));
    }

    private static async Task<IResult> Create([FromBody] StopRequest req, AppDbContext db, RequestUser ru)
    {
        if (string.IsNullOrWhiteSpace(req.Name)) return Results.Problem("Имя остановки обязательно", statusCode: 400);
        var shape = (req.ShapeType ?? "circle").ToLowerInvariant();
        if (shape is not ("circle" or "polygon")) return Results.Problem("Неизвестная форма остановки", statusCode: 400);
        var (lat, lon, polygon) = NormalizeGeometry(req, shape);
        if (lat is null) return Results.Problem("Не указаны координаты остановки", statusCode: 400);

        // The depot is taken from the account or from the request query parameter.
        return await CreateInternal(req, shape, lat.Value, lon.Value, polygon, db, ru);
    }

    private static async Task<IResult> CreateInternal(StopRequest req, string shape, double lat, double lon, string? polygon, AppDbContext db, RequestUser ru)
    {
        var depotId = req.DepotId;
        if (depotId is null)
        {
            var acc = await ru.RequireAccountAsync();
            depotId = acc.DepotId;
        }
        if (depotId is null) return Results.Problem("Не указан депот", statusCode: 400);
        await ru.RequireDepotAsync(depotId.Value, p => p.StopsCreate || p.IsAdmin);
        var stop = new Stop
        {
            DepotId = depotId.Value, Name = req.Name.Trim(), Description = req.Description,
            TypesMask = req.TypesMask ?? 0, ShapeType = shape, Lat = lat, Lon = lon,
            RadiusMeters = req.RadiusMeters ?? 30, PolygonGeoJson = polygon
        };
        db.Stops.Add(stop);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/stops/{stop.Id}", new StopDto(stop.Id, stop.Name, stop.Description, stop.TypesMask, stop.ShapeType, stop.Lat, stop.Lon, stop.RadiusMeters, stop.PolygonGeoJson, 0, new List<string>()));
    }

    private static (double? Lat, double? Lon, string? Polygon) NormalizeGeometry(StopRequest req, string shape)
    {
        if (shape == "polygon")
        {
            if (string.IsNullOrWhiteSpace(req.PolygonGeoJson)) return (null, null, null);
            try
            {
                var points = ParsePolygon(req.PolygonGeoJson!);
                if (points.Count < 3) return (null, null, null);
                var lat = points.Average(p => p.Lat);
                var lon = points.Average(p => p.Lon);
                return (lat, lon, req.PolygonGeoJson);
            }
            catch
            {
                return (null, null, null);
            }
        }
        return (req.Lat, req.Lon, null);
    }

    private static List<(double Lat, double Lon)> ParsePolygon(string geojson)
    {
        using var doc = JsonDocument.Parse(geojson);
        var root = doc.RootElement;
        var coords = root.ValueKind == JsonValueKind.Object && root.TryGetProperty("coordinates", out var c) ? c : root;
        if (coords.ValueKind == JsonValueKind.Array && coords.GetArrayLength() > 0 && coords[0].ValueKind == JsonValueKind.Array)
            coords = coords[0];
        var list = new List<(double, double)>();
        foreach (var p in coords.EnumerateArray())
        {
            if (p.ValueKind == JsonValueKind.Array && p.GetArrayLength() >= 2)
                list.Add((p[1].GetDouble(), p[0].GetDouble()));
        }
        return list;
    }

    private static async Task<IResult> Update(long id, [FromBody] StopRequest req, AppDbContext db, RequestUser ru)
    {
        var stop = await db.Stops.FirstOrDefaultAsync(x => x.Id == id && !x.IsDeleted);
        if (stop is null) return Results.NotFound();
        await ru.RequireDepotAsync(stop.DepotId, p => p.StopsEdit || p.IsAdmin);
        if (string.IsNullOrWhiteSpace(req.Name)) return Results.Problem("Имя остановки обязательно", statusCode: 400);
        var shape = (req.ShapeType ?? stop.ShapeType).ToLowerInvariant();
        var (lat, lon, polygon) = NormalizeGeometry(req, shape);
        if (lat is null) return Results.Problem("Не указаны координаты остановки", statusCode: 400);
        stop.Name = req.Name.Trim();
        stop.Description = req.Description;
        stop.TypesMask = req.TypesMask ?? stop.TypesMask;
        stop.ShapeType = shape;
        stop.Lat = lat.Value;
        stop.Lon = lon.Value;
        stop.RadiusMeters = req.RadiusMeters ?? stop.RadiusMeters;
        stop.PolygonGeoJson = polygon;
        stop.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var membership = await RouteMembership(db, stop.DepotId);
        var m = membership.GetValueOrDefault(id);
        return Results.Ok(new StopDto(stop.Id, stop.Name, stop.Description, stop.TypesMask, stop.ShapeType, stop.Lat, stop.Lon, stop.RadiusMeters, stop.PolygonGeoJson, m.Count, m.Numbers));
    }

    private static async Task<IResult> Delete(long id, AppDbContext db, RequestUser ru)
    {
        var stop = await db.Stops.FirstOrDefaultAsync(x => x.Id == id && !x.IsDeleted);
        if (stop is null) return Results.NotFound();
        await ru.RequireDepotAsync(stop.DepotId, p => p.StopsDelete || p.IsAdmin);
        var (ok, reason) = await TryDeleteStop(stop, db);
        if (!ok) return Results.Problem(reason, statusCode: 409);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> BulkDelete([FromBody] BulkIdsRequest req, AppDbContext db, RequestUser ru)
    {
        var deleted = new List<long>();
        var blocked = new List<object>();
        foreach (var id in req.Ids.Distinct())
        {
            var stop = await db.Stops.FirstOrDefaultAsync(x => x.Id == id && !x.IsDeleted);
            if (stop is null) continue;
            await ru.RequireDepotAsync(stop.DepotId, p => p.StopsDelete || p.IsAdmin);
            var (ok, reason) = await TryDeleteStop(stop, db);
            if (ok) deleted.Add(id);
            else blocked.Add(new { id, name = stop.Name, reason });
        }
        await db.SaveChangesAsync();
        return Results.Ok(new { deleted, blocked });
    }

    private static async Task<(bool Ok, string? Reason)> TryDeleteStop(Stop stop, AppDbContext db)
    {
        var routeStops = await db.RouteStops.Include(x => x.Route).Where(x => x.StopId == stop.Id).ToListAsync();
        var routeIds = routeStops.Select(x => x.RouteId).Distinct().ToList();
        var allRouteStops = await db.RouteStops.Where(x => routeIds.Contains(x.RouteId)).ToListAsync();

        foreach (var rs in routeStops)
        {
            var stops = allRouteStops.Where(x => x.RouteId == rs.RouteId).OrderBy(x => x.Position).ToList();
            var maxPos = stops.Count == 0 ? 0 : stops[^1].Position;
            if (rs.Position == stops[0].Position || rs.Position == maxPos)
                return (false, $"Остановка является первой или последней в маршруте {rs.Route?.Number}");
        }

        // A middle stop can be removed: drop it from the route and from all schedule rows, then renumber.
        foreach (var routeId in routeIds)
        {
            var rsList = allRouteStops.Where(x => x.RouteId == routeId).OrderBy(x => x.Position).ToList();
            var target = rsList.FirstOrDefault(x => x.StopId == stop.Id);
            if (target is null) continue;
            var schedules = await db.Schedules.Include(s => s.Stops).Where(s => s.RouteId == routeId).ToListAsync();
            foreach (var schedule in schedules)
            {
                var row = schedule.Stops.FirstOrDefault(x => x.StopId == stop.Id);
                if (row is not null) schedule.Stops.Remove(row);
                Renumber(schedule.Stops);
            }
            db.RouteSegments.RemoveRange(await db.RouteSegments.Where(x => x.RouteId == routeId).ToListAsync());
            db.RouteStops.Remove(target);
            var remaining = rsList.Where(x => x.Id != target.Id).OrderBy(x => x.Position).ToList();
            for (int i = 0; i < remaining.Count; i++) remaining[i].Position = i;
        }

        stop.IsDeleted = true;
        stop.UpdatedAtUtc = DateTime.UtcNow;
        return (true, null);
    }

    private static void Renumber(List<ScheduleStop> rows)
    {
        var ordered = rows.OrderBy(x => x.Position).ToList();
        for (int i = 0; i < ordered.Count; i++) ordered[i].Position = i;
    }

    private static async Task<IResult> ImportPreview(HttpRequest request, AppDbContext db, RequestUser ru)
    {
        if (!request.HasFormContentType) return Results.Problem("Ожидается multipart/form-data", statusCode: 400);
        var form = await request.ReadFormAsync();
        if (!long.TryParse(form["depotId"], out var depotId)) return Results.Problem("Не указан depotId", statusCode: 400);
        await ru.RequireDepotAsync(depotId, p => p.StopsCreate || p.IsAdmin);
        var file = form.Files.FirstOrDefault();
        if (file is null) return Results.Problem("Файл не передан", statusCode: 400);
        if (file.Length > 10 * 1024 * 1024) return Results.Problem("Файл больше 10 МБ", statusCode: 400);
        try
        {
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms);
            ms.Position = 0;
            string kml;
            if (IsZip(ms))
            {
                using var zip = new ZipArchive(ms, ZipArchiveMode.Read, true);
                var entry = zip.Entries.FirstOrDefault(e => e.Name.EndsWith(".kml", StringComparison.OrdinalIgnoreCase));
                if (entry is null) return Results.Problem("В KMZ не найден KML-файл", statusCode: 400);
                using var sr = new StreamReader(entry.Open(), Encoding.UTF8);
                kml = await sr.ReadToEndAsync();
            }
            else
            {
                using var sr = new StreamReader(ms, Encoding.UTF8);
                kml = await sr.ReadToEndAsync();
            }
            var (elements, warnings) = ParseKml(kml);
            return Results.Ok(new { elements, warnings });
        }
        catch (Exception ex)
        {
            return Results.Problem($"Не удалось разобрать файл: {ex.Message}", statusCode: 400);
        }
    }

    private static bool IsZip(Stream stream)
    {
        var pos = stream.Position;
        var b1 = stream.ReadByte(); var b2 = stream.ReadByte();
        stream.Position = pos;
        return b1 == 0x50 && b2 == 0x4B;
    }

    private static (List<StopImportElement> Elements, List<string> Warnings) ParseKml(string kml)
    {
        var doc = XDocument.Parse(kml);
        var elements = new List<StopImportElement>();
        var warnings = new List<string>();
        int index = 0;
        foreach (var pm in doc.Descendants().Where(e => e.Name.LocalName == "Placemark"))
        {
            index++;
            var name = pm.Descendants().FirstOrDefault(e => e.Name.LocalName == "name")?.Value ?? $"Остановка {index}";
            var description = pm.Descendants().FirstOrDefault(e => e.Name.LocalName == "description")?.Value;
            var point = pm.Descendants().FirstOrDefault(e => e.Name.LocalName == "Point");
            var polygon = pm.Descendants().FirstOrDefault(e => e.Name.LocalName == "Polygon");
            if (point is not null)
            {
                var coords = point.Descendants().FirstOrDefault(e => e.Name.LocalName == "coordinates")?.Value;
                var (lat, lon) = ParseCoord(coords);
                if (lat is null) { warnings.Add($"Точка «{name}» пропущена: нет координат"); continue; }
                elements.Add(new StopImportElement(name, description, "circle", lat.Value, lon.Value, 30, null));
            }
            else if (polygon is not null)
            {
                var coordsText = polygon.Descendants().FirstOrDefault(e => e.Name.LocalName == "coordinates")?.Value;
                var points = ParseCoordList(coordsText);
                if (points.Count < 3) { warnings.Add($"Полигон «{name}» пропущен: менее 3 точек"); continue; }
                var lat = points.Average(p => p.Lat);
                var lon = points.Average(p => p.Lon);
                var ring = points.Select(p => new[] { Math.Round(p.Lon, 7), Math.Round(p.Lat, 7) }).ToList();
                ring.Add(new[] { Math.Round(points[0].Lon, 7), Math.Round(points[0].Lat, 7) });
                var geo = JsonSerializer.Serialize(new { type = "Polygon", coordinates = new[] { ring } });
                elements.Add(new StopImportElement(name, description, "polygon", lat, lon, null, geo));
            }
            else warnings.Add($"Элемент «{name}» пропущен: поддерживаются только точки и полигоны");
        }
        return (elements, warnings);
    }

    private static (double? Lat, double? Lon) ParseCoord(string? text)
    {
        var list = ParseCoordList(text);
        return list.Count > 0 ? (list[0].Lat, list[0].Lon) : (null, null);
    }

    private static List<(double Lat, double Lon)> ParseCoordList(string? text)
    {
        var list = new List<(double, double)>();
        if (string.IsNullOrWhiteSpace(text)) return list;
        foreach (var part in text.Trim().Split(new[] { ' ', '\n', '\r', '\t' }, StringSplitOptions.RemoveEmptyEntries))
        {
            var bits = part.Split(',');
            if (bits.Length >= 2 && double.TryParse(bits[0], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var lon) &&
                double.TryParse(bits[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var lat))
                list.Add((lat, lon));
        }
        return list;
    }

    private static async Task<IResult> ImportConfirm([FromBody] StopImportConfirmRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(req.DepotId, p => p.StopsCreate || p.IsAdmin);
        var depot = await db.Depots.FirstOrDefaultAsync(x => x.Id == req.DepotId);
        if (depot is null) return Results.NotFound();
        var created = 0;
        var warnings = new List<string>();
        foreach (var e in req.Elements)
        {
            if (string.IsNullOrWhiteSpace(e.Name)) { warnings.Add("Элемент без имени пропущен"); continue; }
            db.Stops.Add(new Stop
            {
                DepotId = req.DepotId, Name = e.Name.Trim(), Description = e.Description,
                TypesMask = req.TypesMask, ShapeType = e.ShapeType == "polygon" ? "polygon" : "circle",
                Lat = e.Lat, Lon = e.Lon, RadiusMeters = e.RadiusMeters ?? 30,
                PolygonGeoJson = e.ShapeType == "polygon" ? e.PolygonGeoJson : null
            });
            created++;
        }
        await db.SaveChangesAsync();
        return Results.Ok(new { created, warnings });
    }

    private static async Task<IResult> ExportKml(long depotId, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(depotId);
        var stops = await db.Stops.AsNoTracking().Where(s => s.DepotId == depotId && !s.IsDeleted).OrderBy(s => s.Name).ToListAsync();
        XNamespace ns = "http://www.opengis.net/kml/2.2";
        var placemarks = new List<XElement>();
        foreach (var s in stops)
        {
            string coordinates;
            if (s.ShapeType == "polygon" && !string.IsNullOrWhiteSpace(s.PolygonGeoJson))
            {
                try
                {
                    var points = ParsePolygon(s.PolygonGeoJson);
                    coordinates = string.Join(" ", points.Select(p => $"{p.Lon:0.######},{p.Lat:0.######},0"));
                }
                catch { coordinates = GeoTools.CircleToKml(s.Lat, s.Lon, s.RadiusMeters); }
            }
            else coordinates = GeoTools.CircleToKml(s.Lat, s.Lon, s.RadiusMeters);

            placemarks.Add(new XElement(ns + "Placemark",
                new XElement(ns + "name", s.Name),
                new XElement(ns + "description", s.Description ?? ""),
                new XElement(ns + "ExtendedData",
                    new XElement(ns + "Data", new XAttribute("name", "typesMask"), new XElement(ns + "value", s.TypesMask))),
                new XElement(ns + "Polygon",
                    new XElement(ns + "outerBoundaryIs",
                        new XElement(ns + "LinearRing",
                            new XElement(ns + "coordinates", coordinates))))));
        }
        var doc = new XDocument(new XDeclaration("1.0", "utf-8", null),
            new XElement(ns + "kml", new XElement(ns + "Document",
                new XElement(ns + "name", "CorpTransport stops"), placemarks)));
        var bytes = Encoding.UTF8.GetBytes(doc.Declaration + doc.ToString());
        return Results.File(bytes, "application/vnd.google-earth.kml+xml", "stops.kml");
    }
}
