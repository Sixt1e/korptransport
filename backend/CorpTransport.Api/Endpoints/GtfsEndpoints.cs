using System.Globalization;
using System.IO.Compression;
using System.Text;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace CorpTransport.Api.Endpoints;

public record GtfsExportRequest(
    long? DepotId, string? CompanyName, string? CompanyUrl, string? Timezone, string? Phone, string? Email);
public record GtfsConfirmRequest(string ImportId, long DepotId, string Mode);

public class GtfsStopRow
{
    public string StopId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public double Lat { get; set; }
    public double Lon { get; set; }
}

public class GtfsRouteRow
{
    public string RouteId { get; set; } = "";
    public string ShortName { get; set; } = "";
    public string LongName { get; set; } = "";
    public int RouteType { get; set; }
}

public class GtfsStopTimeRow
{
    public string TripId { get; set; } = "";
    public string StopId { get; set; } = "";
    public int TimeMinutes { get; set; } = -1;
    public int StopSequence { get; set; }
}

public class GtfsTripRow
{
    public string TripId { get; set; } = "";
    public string RouteId { get; set; } = "";
    public string ServiceId { get; set; } = "";
    public string? Headsign { get; set; }
    public string DirectionId { get; set; } = "0";
    public List<GtfsStopTimeRow> StopTimes { get; set; } = new();
}

public class GtfsCalendarRow
{
    public string ServiceId { get; set; } = "";
    public bool Monday { get; set; }
    public bool Tuesday { get; set; }
    public bool Wednesday { get; set; }
    public bool Thursday { get; set; }
    public bool Friday { get; set; }
    public bool Saturday { get; set; }
    public bool Sunday { get; set; }
    public string StartDate { get; set; } = "";
    public string EndDate { get; set; } = "";
}

public class GtfsPackage
{
    public List<GtfsStopRow> Stops { get; set; } = new();
    public List<GtfsRouteRow> Routes { get; set; } = new();
    public List<GtfsTripRow> Trips { get; set; } = new();
    public List<GtfsCalendarRow> Calendars { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
}

public static class GtfsEndpoints
{
    public static void MapGtfsEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/gtfs").RequireAuthorization();
        g.MapPost("/export", Export).DisableAntiforgery();
        g.MapPost("/import/preview", Preview).DisableAntiforgery();
        g.MapPost("/import/confirm", Confirm);
        g.MapGet("/import/{jobId:long}", Job);
    }

    private static int OurType(int gtfsType) => gtfsType switch
    {
        0 => 3,      // tram
        11 => 2,     // trolleybus
        3 => 1,      // bus (also used for minibus in many feeds)
        _ => 1
    };

    private static int GtfsType(int ourType) => ourType switch
    {
        3 => 0,
        2 => 11,
        4 => 3,
        _ => 3
    };

    private static string Csv(params string?[] fields)
        => string.Join(",", fields.Select(f =>
        {
            var v = f ?? "";
            return v.Contains(',') || v.Contains('"') || v.Contains('\n') || v.Contains('\r')
                ? $"\"{v.Replace("\"", "\"\"")}\"" : v;
        }));

    private static string TimeText(int minutes, int dayOffset)
    {
        var abs = minutes + dayOffset * 1440;
        return $"{abs / 60:00}:{abs % 60:00}:00";
    }

    private static async Task<IResult> Export([FromBody] GtfsExportRequest req, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var depotId = req.DepotId ?? account.DepotId;
        if (depotId is null) return Results.Problem("Не указано депо", statusCode: 400);
        await ru.RequireDepotAsync(depotId.Value, p => p.CanAccessRoutes || p.IsAdmin);
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == depotId.Value);
        if (depot is null) return Results.NotFound();

        var routes = await db.Routes.AsNoTracking()
            .Include(r => r.Stops).ThenInclude(rs => rs.Stop)
            .Include(r => r.Schedules).ThenInclude(s => s.Stops).ThenInclude(ss => ss.Stop)
            .Where(r => r.DepotId == depot.Id && !r.IsDeleted)
            .OrderBy(r => r.TransportType).ThenBy(r => r.Number).ToListAsync();
        var schemes = await db.ActionSchemes.AsNoTracking().Where(s => s.DepotId == depot.Id).ToDictionaryAsync(s => s.Id);

        var agencyName = string.IsNullOrWhiteSpace(req.CompanyName) ? (string.IsNullOrWhiteSpace(depot.CompanyName) ? depot.Name : depot.CompanyName) : req.CompanyName!;
        var agencyUrl = string.IsNullOrWhiteSpace(req.CompanyUrl) ? depot.CompanyUrl : req.CompanyUrl!;
        var timezone = string.IsNullOrWhiteSpace(req.Timezone) ? depot.Timezone : req.Timezone!;
        var phone = string.IsNullOrWhiteSpace(req.Phone) ? depot.Phone : req.Phone!;
        var email = string.IsNullOrWhiteSpace(req.Email) ? depot.Email : req.Email!;

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var enc = new UTF8Encoding(false);
            void Write(string name, string content)
            {
                var entry = zip.CreateEntry(name, CompressionLevel.Optimal);
                using var writer = new StreamWriter(entry.Open(), enc);
                writer.Write(content);
            }

            Write("agency.txt", Csv("agency_id", "agency_name", "agency_url", "agency_timezone", "agency_phone", "agency_email") + "\r\n" +
                                  Csv("1", agencyName, agencyUrl, timezone, phone, email) + "\r\n");

            var stops = routes.SelectMany(r => r.Stops).Select(rs => rs.Stop).Where(s => s is not null)
                .Cast<Stop>().DistinctBy(s => s.Id).OrderBy(s => s.Id).ToList();
            var sbStops = new StringBuilder(Csv("stop_id", "stop_name", "stop_desc", "stop_lat", "stop_lon") + "\r\n");
            foreach (var s in stops)
                sbStops.AppendLine(Csv(s.Id.ToString(), s.Name, s.Description, s.Lat.ToString("0.######", CultureInfo.InvariantCulture), s.Lon.ToString("0.######", CultureInfo.InvariantCulture)));
            Write("stops.txt", sbStops.ToString());

            var sbRoutes = new StringBuilder(Csv("route_id", "agency_id", "route_short_name", "route_long_name", "route_desc", "route_type") + "\r\n");
            foreach (var r in routes)
                sbRoutes.AppendLine(Csv(r.Id.ToString(), "1", r.Number, r.Name, r.Description ?? "", GtfsType(r.TransportType).ToString(CultureInfo.InvariantCulture)));
            Write("routes.txt", sbRoutes.ToString());

            var sbTrips = new StringBuilder(Csv("route_id", "service_id", "trip_id", "trip_headsign", "direction_id") + "\r\n");
            var sbTimes = new StringBuilder(Csv("trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence") + "\r\n");
            var usedServices = new Dictionary<string, ActionScheme?>();
            foreach (var r in routes)
            {
                foreach (var s in r.Schedules.Where(s => s.Type == "time"))
                {
                    var serviceId = s.SchemeId is long sid && schemes.TryGetValue(sid, out var scheme) ? $"scheme-{sid}" : "daily";
                    if (!usedServices.ContainsKey(serviceId))
                        usedServices[serviceId] = s.SchemeId is long id2 && schemes.TryGetValue(id2, out var sch) ? sch : null;
                    var headsign = s.Stops.OrderBy(x => x.Position).LastOrDefault()?.Stop?.Name ?? r.Name;
                    sbTrips.AppendLine(Csv(r.Id.ToString(), serviceId, s.Id.ToString(), headsign, "0"));
                    foreach (var row in s.Stops.OrderBy(x => x.Position))
                        sbTimes.AppendLine(Csv(s.Id.ToString(), TimeText(row.TimeMinutes, row.DayOffset), TimeText(row.TimeMinutes, row.DayOffset), row.StopId.ToString(), row.Position.ToString(CultureInfo.InvariantCulture)));
                }
            }
            Write("trips.txt", sbTrips.ToString());
            Write("stop_times.txt", sbTimes.ToString());

            var year = DateTime.UtcNow.Year;
            var sbCalendar = new StringBuilder(Csv("service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date") + "\r\n");
            var sbDates = new StringBuilder(Csv("service_id", "date", "exception_type") + "\r\n");
            foreach (var (serviceId, scheme) in usedServices)
            {
                int mask = scheme?.InactiveDaysMask ?? 0;
                string start = $"{year}-01-01", end = $"{year + 1}-12-31";
                if (scheme is not null)
                {
                    if (!string.IsNullOrWhiteSpace(scheme.SeasonStart)) start = $"{year}-{scheme.SeasonStart}";
                    if (!string.IsNullOrWhiteSpace(scheme.SeasonEnd))
                    {
                        end = $"{year}-{scheme.SeasonEnd}";
                        if (string.CompareOrdinal(scheme.SeasonEnd, scheme.SeasonStart ?? "01-01") < 0) end = $"{year + 1}-{scheme.SeasonEnd}";
                    }
                    if (!string.IsNullOrWhiteSpace(scheme.ExcludedDates))
                        foreach (var date in scheme.ExcludedDates.Split(',', StringSplitOptions.RemoveEmptyEntries))
                            sbDates.AppendLine(Csv(serviceId, date, "2"));
                }
                string Day(int bit) => (mask & (1 << bit)) == 0 ? "1" : "0";
                sbCalendar.AppendLine(Csv(serviceId, Day(0), Day(1), Day(2), Day(3), Day(4), Day(5), Day(6),
                    start.Replace("-", ""), end.Replace("-", "")));
            }
            Write("calendar.txt", sbCalendar.ToString());
            if (sbDates.Length > 0) Write("calendar_dates.txt", sbDates.ToString());
        }

        return Results.File(ms.ToArray(), "application/zip", $"gtfs-{depot.Id}.zip");
    }

    private static async Task<IResult> Preview(HttpRequest request, AppDbContext db, RequestUser ru, IMemoryCache cache)
    {
        if (!request.HasFormContentType) return Results.Problem("Ожидается multipart/form-data", statusCode: 400);
        var form = await request.ReadFormAsync();
        if (!long.TryParse(form["depotId"], out var depotId)) return Results.Problem("Не указан depotId", statusCode: 400);
        await ru.RequireDepotAsync(depotId, p => p.RoutesEdit || p.IsAdmin);
        var file = form.Files.FirstOrDefault();
        if (file is null) return Results.Problem("Файл не передан", statusCode: 400);
        if (file.Length > 10 * 1024 * 1024) return Results.Problem("Файл больше 10 МБ", statusCode: 400);

        try
        {
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms);
            ms.Position = 0;
            var package = Parse(ms);
            var importId = PasswordHasher.RandomToken(12);
            cache.Set($"gtfs-import:{importId}", package, TimeSpan.FromMinutes(30));

            var routeInfos = package.Trips.GroupBy(t => t.RouteId)
                .Select(g =>
                {
                    var route = package.Routes.FirstOrDefault(r => r.RouteId == g.Key);
                    var firstTrip = g.FirstOrDefault();
                    var stopsCount = firstTrip?.StopTimes.Count ?? 0;
                    return new
                    {
                        routeId = g.Key,
                        shortName = route?.ShortName ?? g.Key,
                        longName = route?.LongName ?? "",
                        transportType = OurType(route?.RouteType ?? 3),
                        trips = g.Count(),
                        stopsCount
                    };
                }).ToList();

            return Results.Ok(new
            {
                importId,
                stops = package.Stops.Select(s => new { s.StopId, s.Name, s.Description, s.Lat, s.Lon }),
                routes = routeInfos,
                schemes = package.Calendars.Select(c => new { c.ServiceId, c.StartDate, c.EndDate }),
                warnings = package.Warnings,
                counts = new { stops = package.Stops.Count, routes = routeInfos.Count, trips = package.Trips.Count }
            });
        }
        catch (Exception ex)
        {
            return Results.Problem($"Не удалось разобрать GTFS: {ex.Message}", statusCode: 400);
        }
    }

    private static GtfsPackage Parse(Stream stream)
    {
        var package = new GtfsPackage();
        using var zip = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true);
        string? Read(string name)
        {
            var entry = zip.Entries.FirstOrDefault(e => e.FullName.Equals(name, StringComparison.OrdinalIgnoreCase) ||
                                                         e.Name.Equals(name, StringComparison.OrdinalIgnoreCase));
            if (entry is null) return null;
            using var reader = new StreamReader(entry.Open(), Encoding.UTF8);
            return reader.ReadToEnd();
        }

        var stopsText = Read("stops.txt");
        if (stopsText is null) throw new InvalidOperationException("В архиве нет stops.txt");
        foreach (var row in ParseCsv(stopsText))
        {
            if (!row.TryGetValue("stop_id", out var id) || !row.TryGetValue("stop_name", out var name)) continue;
            if (!row.TryGetValue("stop_lat", out var latText) || !row.TryGetValue("stop_lon", out var lonText)) continue;
            if (!double.TryParse(latText, NumberStyles.Float, CultureInfo.InvariantCulture, out var lat) ||
                !double.TryParse(lonText, NumberStyles.Float, CultureInfo.InvariantCulture, out var lon)) continue;
            package.Stops.Add(new GtfsStopRow
            {
                StopId = id.Trim(), Name = name.Trim(),
                Description = row.GetValueOrDefault("stop_desc")?.Trim(), Lat = lat, Lon = lon
            });
        }

        var routesText = Read("routes.txt") ?? throw new InvalidOperationException("В архиве нет routes.txt");
        foreach (var row in ParseCsv(routesText))
        {
            if (!row.TryGetValue("route_id", out var id)) continue;
            int.TryParse(row.GetValueOrDefault("route_type"), out var type);
            package.Routes.Add(new GtfsRouteRow
            {
                RouteId = id.Trim(), ShortName = row.GetValueOrDefault("route_short_name")?.Trim() ?? "",
                LongName = row.GetValueOrDefault("route_long_name")?.Trim() ?? "", RouteType = type
            });
        }

        var tripsText = Read("trips.txt");
        if (tripsText is null) throw new InvalidOperationException("В архиве нет trips.txt");
        var tripMap = new Dictionary<string, GtfsTripRow>();
        foreach (var row in ParseCsv(tripsText))
        {
            if (!row.TryGetValue("trip_id", out var id) || !row.TryGetValue("route_id", out var routeId)) continue;
            var trip = new GtfsTripRow
            {
                TripId = id.Trim(), RouteId = routeId.Trim(),
                ServiceId = row.GetValueOrDefault("service_id")?.Trim() ?? "daily",
                Headsign = row.GetValueOrDefault("trip_headsign")?.Trim(),
                DirectionId = row.GetValueOrDefault("direction_id")?.Trim() ?? "0"
            };
            package.Trips.Add(trip);
            tripMap[trip.TripId] = trip;
        }

        var timesText = Read("stop_times.txt");
        if (timesText is not null)
        {
            foreach (var row in ParseCsv(timesText))
            {
                if (!row.TryGetValue("trip_id", out var tripId) || !row.TryGetValue("stop_id", out var stopId)) continue;
                if (!tripMap.TryGetValue(tripId.Trim(), out var trip)) continue;
                var timeText = row.GetValueOrDefault("arrival_time");
                if (string.IsNullOrWhiteSpace(timeText)) timeText = row.GetValueOrDefault("departure_time");
                int.TryParse(row.GetValueOrDefault("stop_sequence"), out var seq);
                trip.StopTimes.Add(new GtfsStopTimeRow
                {
                    TripId = tripId.Trim(), StopId = stopId.Trim(), TimeMinutes = ParseGtfsTime(timeText), StopSequence = seq
                });
            }
            foreach (var trip in package.Trips) trip.StopTimes = trip.StopTimes.OrderBy(x => x.StopSequence).ToList();
        }

        var calendarText = Read("calendar.txt");
        if (calendarText is not null)
        {
            foreach (var row in ParseCsv(calendarText))
            {
                if (!row.TryGetValue("service_id", out var serviceId)) continue;
                package.Calendars.Add(new GtfsCalendarRow
                {
                    ServiceId = serviceId.Trim(),
                    Monday = row.GetValueOrDefault("monday") == "1", Tuesday = row.GetValueOrDefault("tuesday") == "1",
                    Wednesday = row.GetValueOrDefault("wednesday") == "1", Thursday = row.GetValueOrDefault("thursday") == "1",
                    Friday = row.GetValueOrDefault("friday") == "1", Saturday = row.GetValueOrDefault("saturday") == "1",
                    Sunday = row.GetValueOrDefault("sunday") == "1",
                    StartDate = row.GetValueOrDefault("start_date") ?? "", EndDate = row.GetValueOrDefault("end_date") ?? ""
                });
            }
        }

        if (package.Stops.Count == 0) package.Warnings.Add("В файле нет остановок");
        if (package.Routes.Count == 0) package.Warnings.Add("В файле нет маршрутов");
        if (package.Trips.Count == 0) package.Warnings.Add("В файле нет рейсов");
        return package;
    }

    private static int ParseGtfsTime(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return -1;
        var parts = text.Trim().Split(':');
        if (parts.Length < 2) return -1;
        if (!int.TryParse(parts[0], out var h) || !int.TryParse(parts[1], out var m)) return -1;
        return h * 60 + m;
    }

    private static List<Dictionary<string, string>> ParseCsv(string text)
    {
        var rows = new List<List<string>>();
        var row = new List<string>();
        var field = new StringBuilder();
        bool inQuotes = false;
        if (text.Length > 0 && text[0] == '\uFEFF') text = text[1..];
        for (int i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (inQuotes)
            {
                if (c == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                    else inQuotes = false;
                }
                else field.Append(c);
            }
            else
            {
                if (c == '"') inQuotes = true;
                else if (c == ',') { row.Add(field.ToString()); field.Clear(); }
                else if (c == '\n')
                {
                    row.Add(field.ToString()); field.Clear();
                    if (row.Any(x => !string.IsNullOrWhiteSpace(x))) rows.Add(row);
                    row = new List<string>();
                }
                else if (c != '\r') field.Append(c);
            }
        }
        if (field.Length > 0 || row.Count > 0)
        {
            row.Add(field.ToString());
            if (row.Any(x => !string.IsNullOrWhiteSpace(x))) rows.Add(row);
        }
        if (rows.Count == 0) return new List<Dictionary<string, string>>();
        var headers = rows[0].Select(h => h.Trim().ToLowerInvariant()).ToList();
        var result = new List<Dictionary<string, string>>();
        foreach (var r in rows.Skip(1))
        {
            var dict = new Dictionary<string, string>();
            for (int i = 0; i < headers.Count && i < r.Count; i++) dict[headers[i]] = r[i];
            result.Add(dict);
        }
        return result;
    }

    private static async Task<IResult> Confirm([FromBody] GtfsConfirmRequest req, AppDbContext db, RequestUser ru, IMemoryCache cache, TripGenerationService gen)
    {
        await ru.RequireDepotAsync(req.DepotId, p => p.RoutesEdit || p.IsAdmin);
        if (!cache.TryGetValue($"gtfs-import:{req.ImportId}", out GtfsPackage? package) || package is null)
            return Results.Problem("Импорт устарел. Загрузите файл заново", statusCode: 400);
        var depot = await db.Depots.FirstOrDefaultAsync(d => d.Id == req.DepotId);
        if (depot is null) return Results.NotFound();
        var mode = string.Equals(req.Mode, "add", StringComparison.OrdinalIgnoreCase) ? "add" : "merge";
        var warnings = new List<string>();
        int created = 0, updated = 0, skipped = 0;

        // Transport type for each GTFS route.
        var routeTypes = package.Routes.ToDictionary(r => r.RouteId, r => OurType(r.RouteType));
        // Type mask per GTFS stop based on the routes that use it.
        var stopMasks = new Dictionary<string, int>();
        foreach (var trip in package.Trips)
        {
            if (!routeTypes.TryGetValue(trip.RouteId, out var type)) continue;
            var bit = TransportTypes.Bit(type);
            foreach (var st in trip.StopTimes)
                stopMasks[st.StopId] = stopMasks.GetValueOrDefault(st.StopId) | bit;
        }

        var existingStops = await db.Stops.Where(s => s.DepotId == depot.Id && !s.IsDeleted).ToListAsync();
        var stopMap = new Dictionary<string, long>();
        foreach (var row in package.Stops)
        {
            var existing = existingStops.FirstOrDefault(s => string.Equals(s.Name, row.Name, StringComparison.OrdinalIgnoreCase));
            if (existing is null)
            {
                var stop = new Stop
                {
                    DepotId = depot.Id, Name = row.Name, Description = row.Description,
                    Lat = row.Lat, Lon = row.Lon, TypesMask = stopMasks.GetValueOrDefault(row.StopId),
                    ShapeType = "circle", RadiusMeters = 30
                };
                db.Stops.Add(stop);
                await db.SaveChangesAsync();
                stopMap[row.StopId] = stop.Id;
                existingStops.Add(stop);
                created++;
            }
            else
            {
                if (mode == "merge")
                {
                    existing.Lat = row.Lat; existing.Lon = row.Lon;
                    if (!string.IsNullOrWhiteSpace(row.Description)) existing.Description = row.Description;
                    existing.TypesMask |= stopMasks.GetValueOrDefault(row.StopId);
                    existing.UpdatedAtUtc = DateTime.UtcNow;
                    updated++;
                }
                stopMap[row.StopId] = existing.Id;
            }
        }
        await db.SaveChangesAsync();

        var existingRoutes = await db.Routes.Where(r => r.DepotId == depot.Id && !r.IsDeleted).ToListAsync();
        var existingKeys = existingRoutes.Select(r => (r.Number, r.TransportType)).ToHashSet();

        // Group trips by route, direction and stop sequence (pattern).
        var groups = package.Trips.Where(t => t.StopTimes.Count >= 2).GroupBy(t =>
        {
            var seq = string.Join(",", t.StopTimes.OrderBy(s => s.StopSequence).Select(s => s.StopId));
            return (t.RouteId, t.DirectionId, Seq: seq);
        }).ToList();

        // In merge mode, soft-delete routes with the same number/type before importing them.
        var groupKeys = groups.Select(g =>
        {
            var route = package.Routes.FirstOrDefault(r => r.RouteId == g.Key.RouteId);
            var shortName = SanitizeNumber(route?.ShortName ?? g.Key.RouteId);
            var type = OurType(route?.RouteType ?? 3);
            return (shortName, type);
        }).Distinct().ToList();
        if (mode == "merge")
        {
            foreach (var route in existingRoutes.Where(r => groupKeys.Contains((r.Number, r.TransportType))))
            {
                route.IsDeleted = true; route.IsEnabled = false; route.UpdatedAtUtc = DateTime.UtcNow;
            }
            await db.SaveChangesAsync();
        }

        var schemes = await db.ActionSchemes.Where(s => s.DepotId == depot.Id).ToListAsync();
        var calendarMap = package.Calendars.ToDictionary(c => c.ServiceId);

        foreach (var group in groups)
        {
            var routeInfo = package.Routes.FirstOrDefault(r => r.RouteId == group.Key.RouteId);
            if (routeInfo is null) { skipped++; continue; }
            if (mode == "add" && existingKeys.Contains((SanitizeNumber(routeInfo.ShortName), OurType(routeInfo.RouteType))))
            {
                skipped++;
                continue;
            }
            var stopIds = group.Key.Seq.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList();
            if (stopIds.Count > 100)
            {
                warnings.Add($"Маршрут «{routeInfo.ShortName}» пропущен: более 100 остановок");
                skipped++;
                continue;
            }
            var mapped = stopIds.Select(id => stopMap.GetValueOrDefault(id)).ToList();
            if (mapped.Any(id => id == 0))
            {
                warnings.Add($"Маршрут «{routeInfo.ShortName}» пропущен: неизвестная остановка");
                skipped++;
                continue;
            }
            var number = SanitizeNumber(routeInfo.ShortName);
            var route = new Route
            {
                DepotId = depot.Id, Number = number,
                Name = string.IsNullOrWhiteSpace(routeInfo.LongName) ? number : routeInfo.LongName,
                Description = routeInfo.LongName, TransportType = OurType(routeInfo.RouteType),
                IsEnabled = true, AutoAssign = false, IsRing = mapped.Count > 1 && mapped[0] == mapped[^1]
            };
            for (int i = 0; i < mapped.Count; i++) route.Stops.Add(new RouteStop { StopId = mapped[i], Position = i });
            db.Routes.Add(route);
            await db.SaveChangesAsync();
            created++;

            foreach (var trip in group)
            {
                // Create or reuse an action scheme for the GTFS service id.
                ActionScheme? scheme = null;
                if (!string.IsNullOrWhiteSpace(trip.ServiceId))
                {
                    var schemeName = $"GTFS {trip.ServiceId}".Trim();
                    if (trip.ServiceId != "daily")
                    {
                        scheme = schemes.FirstOrDefault(s => s.Name == schemeName);
                        if (scheme is null)
                        {
                            var cal = calendarMap.GetValueOrDefault(trip.ServiceId);
                            int mask = 0;
                            if (cal is not null)
                            {
                                if (!cal.Monday) mask |= 1;
                                if (!cal.Tuesday) mask |= 2;
                                if (!cal.Wednesday) mask |= 4;
                                if (!cal.Thursday) mask |= 8;
                                if (!cal.Friday) mask |= 16;
                                if (!cal.Saturday) mask |= 32;
                                if (!cal.Sunday) mask |= 64;
                            }
                            scheme = new ActionScheme
                            {
                                DepotId = depot.Id, Name = schemeName, InactiveDaysMask = mask,
                                SeasonStart = ToMmdd(cal?.StartDate), SeasonEnd = ToMmdd(cal?.EndDate)
                            };
                            db.ActionSchemes.Add(scheme);
                            await db.SaveChangesAsync();
                            schemes.Add(scheme);
                        }
                    }
                }

                var times = new Dictionary<long, int>();
                foreach (var st in trip.StopTimes)
                {
                    if (stopMap.TryGetValue(st.StopId, out var sid)) times[sid] = st.TimeMinutes;
                }
                var schedule = new Schedule { RouteId = route.Id, Type = "time", SchemeId = scheme?.Id };
                for (int i = 0; i < mapped.Count; i++)
                {
                    var time = times.GetValueOrDefault(mapped[i], -1);
                    schedule.Stops.Add(new ScheduleStop
                    {
                        StopId = mapped[i], Position = i, TimeMinutes = time < 0 ? -1 : time % 1440,
                        DayOffset = time < 0 ? 0 : time / 1440, IsMandatory = i == 0 || i == mapped.Count - 1
                    });
                }
                if (schedule.Stops.Count < 2 || schedule.Stops[0].TimeMinutes < 0 || schedule.Stops[^1].TimeMinutes < 0)
                {
                    warnings.Add($"Рейс {trip.TripId} пропущен: не указано время начальной или конечной остановки");
                    skipped++;
                    continue;
                }
                db.Schedules.Add(schedule);
                created++;
            }
            await db.SaveChangesAsync();
        }

        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        await gen.GenerateTripsAsync(depot.Id, today);
        await gen.GenerateTripsAsync(depot.Id, today.AddDays(1));

        var job = new ImportJob
        {
            Kind = "gtfs", Status = "completed", CreatedCount = created, UpdatedCount = updated,
            SkippedCount = skipped, Warnings = string.Join(" | ", warnings)
        };
        db.ImportJobs.Add(job);
        await db.SaveChangesAsync();
        return Results.Ok(new { jobId = job.Id, created, updated, skipped, warnings, mode });
    }

    private static string SanitizeNumber(string? value)
    {
        var text = new string((value ?? "").Where(char.IsLetterOrDigit).ToArray());
        if (text.Length == 0) text = "GTFS";
        return text.Length > 8 ? text[..8] : text;
    }

    private static string? ToMmdd(string? yyyymmdd)
        => string.IsNullOrWhiteSpace(yyyymmdd) || yyyymmdd.Length < 8
            ? null : $"{yyyymmdd[4..6]}-{yyyymmdd[6..8]}";

    private static async Task<IResult> Job(long jobId, AppDbContext db)
    {
        var job = await db.ImportJobs.AsNoTracking().FirstOrDefaultAsync(j => j.Id == jobId);
        if (job is null) return Results.NotFound();
        return Results.Ok(new
        {
            job.Id, job.Kind, job.Status, job.CreatedCount, job.UpdatedCount, job.SkippedCount,
            warnings = job.Warnings.Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
            job.CreatedAtUtc
        });
    }
}
