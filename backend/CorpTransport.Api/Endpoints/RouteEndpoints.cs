using System.Text.RegularExpressions;
using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record RouteCreateRequest(string Number, long[] StopIds, bool IsRing, int TransportType, string? Description, long DepotId, bool? AutoAssign);
public record RouteUpdateRequest(string? Number, int? TransportType, string? Description, bool? AutoAssign, bool? IsEnabled);
public record RouteStopsRequest(long[] StopIds, bool? IsRing);
public record RouteSegmentRequest(int FromPos, int ToPos, string GeoJson);
public record RouteObjectsRequest(string[]? Objects, string[]? Groups, bool? AutoAssign);
public record RouteBulkEnableRequest(long[] Ids, bool Enabled);
public record RouteBulkBindRequest(long[] RouteIds, string[]? Objects, string[]? Groups);
public record RouteRingRequest(bool? Force);

public static class RouteEndpoints
{
    private static readonly Regex NumberRegex = new(@"^[\p{L}\p{N}]{1,8}$", RegexOptions.Compiled);

    public static void MapRouteEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/routes").RequireAuthorization();
        g.MapGet("", List);
        g.MapGet("/{id:long}", Get);
        g.MapPost("", Create);
        g.MapPut("/{id:long}", Update);
        g.MapDelete("/{id:long}", Delete);
        g.MapPut("/{id:long}/stops", UpdateStops);
        g.MapPut("/{id:long}/segments", UpdateSegment);
        g.MapPost("/{id:long}/ring", AddRing);
        g.MapDelete("/{id:long}/ring", RemoveRing);
        g.MapGet("/{id:long}/objects", GetObjects);
        g.MapPut("/{id:long}/objects", UpdateObjects);
        g.MapPost("/{id:long}/copy", Copy);
        g.MapPost("/bulk-enable", BulkEnable);
        g.MapPost("/bulk-bind-objects", BulkBind);
        g.MapPost("/bulk-delete", BulkDelete);
    }

    private static async Task<(Route Route, EffectivePermissions Perms)> LoadForRead(long id, AppDbContext db, RequestUser ru, PermissionService ps, bool requireEdit = false)
    {
        var route = await LoadRoute(id, db);
        if (route is null || route.IsDeleted) throw new ApiException("Маршрут не найден", 404);
        var perms = await ru.RequireDepotAsync(route.DepotId, p => requireEdit ? (p.RoutesEdit || p.IsAdmin) : p.CanAccessRoutes);
        if (!perms.IsAdmin && perms.RouteGroupId is long)
        {
            var acc = await ru.RequireAccountAsync();
            var visible = await ps.GetVisibleRouteIdsAsync(acc, route.DepotId, perms);
            if (!visible.Contains(id)) throw new ApiException("Маршрут недоступен в вашей группе маршрутов", 403);
        }
        return (route, perms);
    }

    private static Task<Route?> LoadRoute(long id, AppDbContext db)
        => db.Routes
            .Include(r => r.Stops).ThenInclude(s => s.Stop)
            .Include(r => r.BoundObjects)
            .Include(r => r.Schedules).ThenInclude(s => s.Stops)
            .FirstOrDefaultAsync(r => r.Id == id);

    private static async Task<RouteDetailsDto> ToDetails(Route route, AppDbContext db)
    {
        var schemeNames = await db.ActionSchemes.Where(s => s.DepotId == route.DepotId)
            .ToDictionaryAsync(s => s.Id, s => s.Name);
        var objectNames = await db.TelemetryObjects.ToDictionaryAsync(o => o.Id, o => o.Name);
        foreach (var gr in await db.TelemetryGroups.ToListAsync()) objectNames[gr.Id] = gr.Name;

        var stopIds = route.Stops.Select(s => s.StopId)
            .Concat(route.Schedules.SelectMany(s => s.Stops).Select(x => x.StopId)).Distinct().ToList();
        var stops = await db.Stops.AsNoTracking().Where(s => stopIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id);

        var schedules = route.Schedules
            .Select(s => DtoMappers.ToScheduleDto(s,
                s.SchemeId is long sid && schemeNames.TryGetValue(sid, out var sn) ? sn : null,
                s.ObjectId is not null && objectNames.TryGetValue(s.ObjectId, out var on) ? on : null,
                stops))
            .OrderBy(s => s.Stops.Count == 0 ? int.MaxValue : s.Stops.Min(x => x.TimeMinutes + x.DayOffset * 1440))
            .ToList();

        return new RouteDetailsDto(
            route.Id, route.DepotId, route.Number, route.Name, route.Description, route.TransportType,
            route.IsEnabled, route.IsRing, route.AutoAssign, route.IsDeleted, route.CreatedAtUtc, route.UpdatedAtUtc,
            route.Stops.OrderBy(s => s.Position).Select(s => new RouteStopDto(
                s.Id, s.Position, s.StopId, s.Stop?.Name ?? "?", s.Stop?.Description, s.Stop?.TypesMask ?? 0,
                s.Stop?.Lat ?? 0, s.Stop?.Lon ?? 0, s.Stop?.ShapeType ?? "circle", s.Stop?.RadiusMeters ?? 0, s.Stop?.PolygonGeoJson)).ToList(),
            schedules,
            route.BoundObjects.Select(o => new RouteObjectDto(o.ObjectId, o.IsGroup,
                objectNames.TryGetValue(o.ObjectId, out var n) ? n : "Неизвестный объект")).ToList());
    }

    private static async Task<IResult> List(long depotId, int? type, string? search, int? page, int? pageSize, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var perms = await ru.RequireDepotAsync(depotId, p => p.CanAccessRoutes);
        var acc = await ru.RequireAccountAsync();
        var visible = await ps.GetVisibleRouteIdsAsync(acc, depotId, perms);
        var q = db.Routes.AsNoTracking().Where(r => r.DepotId == depotId && !r.IsDeleted);
        if (!perms.IsAdmin && perms.RouteGroupId is not null) q = q.Where(r => visible.Contains(r.Id));
        if (type is int t) q = q.Where(r => r.TransportType == t);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            q = q.Where(r => r.Number.ToLower().Contains(term) || r.Name.ToLower().Contains(term) ||
                             (r.Description != null && r.Description.ToLower().Contains(term)));
        }
        var total = await q.CountAsync();
        var pageNumber = Math.Max(1, page ?? 1);
        var size = Math.Clamp(pageSize ?? 100, 1, 500);
        var routes = await q.OrderBy(r => r.TransportType).ThenBy(r => r.Number)
            .Skip((pageNumber - 1) * size).Take(size)
            .Select(r => new RouteListItemDto(
                r.Id, r.DepotId, r.Number, r.Name, r.Description, r.TransportType, r.IsEnabled, r.IsRing, r.AutoAssign,
                r.Stops.Count, r.Schedules.Count, r.BoundObjects.Count, r.CreatedAtUtc, r.UpdatedAtUtc))
            .ToListAsync();
        return Results.Ok(new PagedResult<RouteListItemDto>(routes, total, pageNumber, size));
    }

    private static async Task<IResult> Get(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (route, _) = await LoadForRead(id, db, ru, ps);
        return Results.Ok(await ToDetails(route, db));
    }

    private static async Task<IResult> Create([FromBody] RouteCreateRequest req, AppDbContext db, RequestUser ru)
    {
        var perms = await ru.RequireDepotAsync(req.DepotId, p => p.RoutesEdit || p.IsAdmin);
        var number = (req.Number ?? "").Trim();
        if (!NumberRegex.IsMatch(number)) return Results.Problem("Номер маршрута: 1–8 букв или цифр", statusCode: 400);
        if (req.TransportType is < 1 or > 4) return Results.Problem("Неизвестный тип транспорта", statusCode: 400);
        var (ok, error, stopIds) = await ValidateStops(req.DepotId, req.StopIds, req.TransportType, req.IsRing, db);
        if (!ok) return Results.Problem(error!, statusCode: 400);

        var route = new Route
        {
            DepotId = req.DepotId, Number = number, Description = req.Description,
            TransportType = req.TransportType, IsRing = req.IsRing, IsEnabled = false,
            AutoAssign = req.AutoAssign ?? false,
            Name = await BuildName(stopIds, db)
        };
        for (int i = 0; i < stopIds.Count; i++) route.Stops.Add(new RouteStop { StopId = stopIds[i], Position = i });
        db.Routes.Add(route);
        await db.SaveChangesAsync();

        var stops = await db.Stops.Where(s => stopIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id);
        var times = ScheduleRules.EstimateTimes(stopIds, stops, 0);
        var schedule = new Schedule
        {
            RouteId = route.Id, Type = "time",
            Stops = times.Select((t, i) => new ScheduleStop
            {
                StopId = t.StopId, Position = i, TimeMinutes = t.TimeMinutes, DayOffset = t.DayOffset,
                IsMandatory = i == 0 || i == times.Count - 1
            }).ToList()
        };
        db.Schedules.Add(schedule);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/routes/{route.Id}", await ToDetails(await LoadRoute(route.Id, db)!, db));
    }

    private static async Task<(bool Ok, string? Error, List<long> StopIds)> ValidateStops(long depotId, long[] stopIds, int transportType, bool ring, AppDbContext db)
    {
        if (stopIds is null || stopIds.Length < 2) return (false, "Маршрут должен содержать от 2 до 100 остановок", new List<long>());
        var list = stopIds.ToList();
        if (ring && list[^1] != list[0]) list.Add(list[0]);
        if (list.Count > 100) return (false, "Маршрут должен содержать от 2 до 100 остановок", new List<long>());
        var distinct = list.Distinct().ToList();
        var stops = await db.Stops.Where(s => distinct.Contains(s.Id) && s.DepotId == depotId && !s.IsDeleted).ToListAsync();
        if (stops.Count != distinct.Count) return (false, "Некоторые остановки не найдены в депо", new List<long>());
        foreach (var id in list)
        {
            var stop = stops.First(s => s.Id == id);
            if (!TransportTypes.Supports(stop.TypesMask, transportType))
                return (false, $"Остановка «{stop.Name}» не поддерживает выбранный тип транспорта", new List<long>());
        }
        return (true, null, list);
    }

    private static async Task<string> BuildName(List<long> stopIds, AppDbContext db)
    {
        var firstId = stopIds[0];
        var lastId = stopIds[^1];
        var first = await db.Stops.Where(s => s.Id == firstId).Select(s => s.Name).FirstOrDefaultAsync();
        var last = await db.Stops.Where(s => s.Id == lastId).Select(s => s.Name).FirstOrDefaultAsync();
        return $"{first} — {last}";
    }

    private static async Task<IResult> Update(long id, [FromBody] RouteUpdateRequest req, AppDbContext db, RequestUser ru, TripGenerationService gen)
    {
        var (route, perms) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: true);
        if (req.Number is not null)
        {
            var number = req.Number.Trim();
            if (!NumberRegex.IsMatch(number)) return Results.Problem("Номер маршрута: 1–8 букв или цифр", statusCode: 400);
            route.Number = number;
        }
        if (req.TransportType is int tt)
        {
            if (tt is < 1 or > 4) return Results.Problem("Неизвестный тип транспорта", statusCode: 400);
            if (tt != route.TransportType)
            {
                var stopIds = route.Stops.Select(s => s.StopId).ToList();
                var stops = await db.Stops.Where(s => stopIds.Contains(s.Id)).ToListAsync();
                var bad = stops.FirstOrDefault(s => !TransportTypes.Supports(s.TypesMask, tt));
                if (bad is not null) return Results.Problem($"Остановка «{bad.Name}» не поддерживает тип транспорта", statusCode: 409);
                route.TransportType = tt;
            }
        }
        if (req.Description is not null) route.Description = req.Description;
        if (req.AutoAssign is bool auto)
        {
            if (auto && route.IsRing) return Results.Problem("Автоназначение недоступно для кольцевых маршрутов", statusCode: 409);
            if (auto && !(perms.ObjectsBind || perms.IsAdmin))
                return Results.Problem("Для автоназначения нужно право привязки объектов", statusCode: 403);
            route.AutoAssign = auto;
        }
        if (req.IsEnabled is bool enabled)
        {
            route.IsEnabled = enabled;
            if (enabled)
            {
                var depot = await db.Depots.AsNoTracking().FirstAsync(d => d.Id == route.DepotId);
                var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
                await gen.GenerateTripsAsync(route.DepotId, today);
                await gen.GenerateTripsAsync(route.DepotId, today.AddDays(1));
            }
        }
        route.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.Ok(await ToDetails(await LoadRoute(route.Id, db)!, db));
    }

    private static async Task<IResult> Delete(long id, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: true);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var future = await db.Trips.Where(t => t.RouteId == id && t.Date >= today && t.Status == TripStatus.Planned).ToListAsync();
        db.Trips.RemoveRange(future);
        route.IsDeleted = true;
        route.IsEnabled = false;
        route.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> Copy(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (source, _) = await LoadForRead(id, db, ru, ps, requireEdit: true);
        var copy = new Route
        {
            DepotId = source.DepotId, Number = source.Number, Name = source.Name,
            Description = string.IsNullOrWhiteSpace(source.Description) ? "Копия" : source.Description + " (копия)",
            TransportType = source.TransportType, IsEnabled = false, IsRing = source.IsRing, AutoAssign = source.AutoAssign
        };
        foreach (var rs in source.Stops.OrderBy(x => x.Position))
            copy.Stops.Add(new RouteStop { StopId = rs.StopId, Position = rs.Position });
        foreach (var o in source.BoundObjects)
            copy.BoundObjects.Add(new RouteObject { ObjectId = o.ObjectId, IsGroup = o.IsGroup });
        db.Routes.Add(copy);
        await db.SaveChangesAsync();
        foreach (var sch in source.Schedules)
        {
            var ns = new Schedule
            {
                RouteId = copy.Id, Type = sch.Type, SchemeId = sch.SchemeId, ObjectId = sch.ObjectId,
                RelativePeriodMinutes = sch.RelativePeriodMinutes
            };
            foreach (var row in sch.Stops)
                ns.Stops.Add(new ScheduleStop { StopId = row.StopId, Position = row.Position, TimeMinutes = row.TimeMinutes, DayOffset = row.DayOffset, IsMandatory = row.IsMandatory });
            db.Schedules.Add(ns);
        }
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/routes/{copy.Id}", await ToDetails(await LoadRoute(copy.Id, db)!, db));
    }

    private static async Task<IResult> UpdateStops(long id, [FromBody] RouteStopsRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: true);
        var ring = req.IsRing ?? route.IsRing;
        var (ok, error, stopIds) = await ValidateStops(route.DepotId, req.StopIds, route.TransportType, ring, db);
        if (!ok) return Results.Problem(error!, statusCode: 400);

        // Preserve schedule rows by position: replace the stop, keep the time; new rows start empty.
        var schedules = await db.Schedules.Include(s => s.Stops).Where(s => s.RouteId == id).ToListAsync();
        foreach (var schedule in schedules)
        {
            var oldRows = schedule.Stops.OrderBy(x => x.Position).ToList();
            db.ScheduleStops.RemoveRange(oldRows);
            schedule.Stops.Clear();
            for (int i = 0; i < stopIds.Count; i++)
            {
                var time = i < oldRows.Count ? oldRows[i].TimeMinutes : -1;
                var day = i < oldRows.Count ? oldRows[i].DayOffset : 0;
                schedule.Stops.Add(new ScheduleStop
                {
                    StopId = stopIds[i], Position = i, TimeMinutes = time, DayOffset = day,
                    IsMandatory = i == 0 || i == stopIds.Count - 1
                });
            }
            FixBoundaries(schedule.Stops);
        }

        db.RouteSegments.RemoveRange(await db.RouteSegments.Where(s => s.RouteId == id).ToListAsync());
        db.RouteStops.RemoveRange(await db.RouteStops.Where(s => s.RouteId == id).ToListAsync());
        for (int i = 0; i < stopIds.Count; i++)
            db.RouteStops.Add(new RouteStop { RouteId = id, StopId = stopIds[i], Position = i });

        route.Name = await BuildName(stopIds, db);
        route.IsRing = stopIds.Count > 1 && stopIds[0] == stopIds[^1];
        route.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.Ok(await ToDetails(await LoadRoute(id, db)!, db));
    }

    private static void FixBoundaries(List<ScheduleStop> rows)
    {
        var ordered = rows.OrderBy(x => x.Position).ToList();
        if (ordered.Count == 0) return;
        if (ordered[0].TimeMinutes < 0) { ordered[0].TimeMinutes = 0; ordered[0].DayOffset = 0; }
        if (ordered[^1].TimeMinutes < 0)
        {
            var last = ordered[^1];
            var prev = ordered.Take(ordered.Count - 1).LastOrDefault(x => x.TimeMinutes >= 0);
            last.TimeMinutes = prev is null ? 0 : prev.TimeMinutes + 1;
            last.DayOffset = prev is null ? 0 : prev.DayOffset + (last.TimeMinutes >= 1440 ? 1 : 0);
            last.TimeMinutes %= 1440;
        }
    }

    private static async Task<IResult> UpdateSegment(long id, [FromBody] RouteSegmentRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: true);
        if (req.FromPos < 0 || req.ToPos < req.FromPos || req.ToPos >= route.Stops.Count)
            return Results.Problem("Некорректный диапазон сегмента", statusCode: 400);
        var segment = await db.RouteSegments.FirstOrDefaultAsync(s => s.RouteId == id && s.FromPos == req.FromPos && s.ToPos == req.ToPos);
        if (segment is null)
        {
            segment = new RouteSegment { RouteId = id, FromPos = req.FromPos, ToPos = req.ToPos, GeoJson = req.GeoJson };
            db.RouteSegments.Add(segment);
        }
        else segment.GeoJson = req.GeoJson;
        await db.SaveChangesAsync();
        return Results.Ok(new { segment.Id, segment.FromPos, segment.ToPos, segment.GeoJson });
    }

    private static async Task<IResult> AddRing(long id, [FromBody] RouteRingRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: true);
        if (route.IsRing) return Results.Ok(await ToDetails(route, db));
        if (route.Stops.Count < 2) return Results.Problem("Для закольцовывания нужны минимум две остановки", statusCode: 409);
        if (route.AutoAssign && req.Force != true)
            return Results.Problem("Закольцовывание отключит автоназначение. Подтвердите операцию.", statusCode: 409);
        var first = route.Stops.OrderBy(x => x.Position).First();
        var existing = route.Stops.OrderBy(x => x.Position).ToList();
        var newPos = existing[^1].Position + 1;
        db.RouteStops.Add(new RouteStop { RouteId = id, StopId = first.StopId, Position = newPos });
        foreach (var schedule in route.Schedules)
        {
            var rows = schedule.Stops.OrderBy(x => x.Position).ToList();
            var last = rows[^1];
            var abs = last.TimeMinutes + last.DayOffset * 1440 + 1;
            schedule.Stops.Add(new ScheduleStop
            {
                StopId = first.StopId, Position = newPos, TimeMinutes = abs % 1440, DayOffset = abs / 1440,
                IsMandatory = true
            });
        }
        route.IsRing = true;
        route.AutoAssign = false;
        route.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.Ok(await ToDetails(await LoadRoute(id, db)!, db));
    }

    private static async Task<IResult> RemoveRing(long id, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: true);
        if (!route.IsRing) return Results.Ok(await ToDetails(route, db));
        var stops = route.Stops.OrderBy(x => x.Position).ToList();
        if (stops.Count > 1 && stops[0].StopId == stops[^1].StopId)
        {
            db.RouteStops.Remove(stops[^1]);
            foreach (var schedule in route.Schedules)
            {
                var rows = schedule.Stops.OrderBy(x => x.Position).ToList();
                if (rows.Count > 1 && rows[^1].StopId == stops[0].StopId)
                    db.ScheduleStops.Remove(rows[^1]);
            }
        }
        route.IsRing = false;
        route.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.Ok(await ToDetails(await LoadRoute(id, db)!, db));
    }

    private static async Task<IResult> GetObjects(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (route, _) = await LoadForRead(id, db, ru, ps);
        var objects = await db.TelemetryObjects.ToListAsync();
        var groups = await db.TelemetryGroups.ToListAsync();
        return Results.Ok(new
        {
            route.AutoAssign,
            objects = route.BoundObjects.Where(o => !o.IsGroup).Select(o => new { o.ObjectId, Name = objects.FirstOrDefault(x => x.Id == o.ObjectId)?.Name ?? "Неизвестный объект" }).ToList(),
            groups = route.BoundObjects.Where(o => o.IsGroup).Select(o => new { o.ObjectId, Name = groups.FirstOrDefault(x => x.Id == o.ObjectId)?.Name ?? "Неизвестный объект" }).ToList(),
            availableObjects = objects.Select(o => new { o.Id, o.Name, o.GroupId }),
            availableGroups = groups.Select(g => new { g.Id, g.Name })
        });
    }

    private static async Task<IResult> UpdateObjects(long id, [FromBody] RouteObjectsRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await LoadForRead(id, db, ru, new PermissionService(db), requireEdit: false);
        var perms = await ru.RequireDepotAsync(route.DepotId, p => p.ObjectsBind || p.IsAdmin);
        var objectIds = req.Objects ?? Array.Empty<string>();
        var groupIds = req.Groups ?? Array.Empty<string>();
        var validObjects = await db.TelemetryObjects.Where(o => objectIds.Contains(o.Id)).Select(o => o.Id).ToListAsync();
        var validGroups = await db.TelemetryGroups.Where(g => groupIds.Contains(g.Id)).Select(g => g.Id).ToListAsync();
        if (validObjects.Count != objectIds.Distinct().Count() || validGroups.Count != groupIds.Distinct().Count())
            return Results.Problem("Некоторые объекты или группы не найдены", statusCode: 400);
        var auto = req.AutoAssign ?? route.AutoAssign;
        if (auto && route.IsRing) return Results.Problem("Автоназначение недоступно для кольцевых маршрутов", statusCode: 409);
        var old = await db.RouteObjects.Where(o => o.RouteId == id).ToListAsync();
        db.RouteObjects.RemoveRange(old);
        foreach (var oid in validObjects) db.RouteObjects.Add(new RouteObject { RouteId = id, ObjectId = oid, IsGroup = false });
        foreach (var gid in validGroups) db.RouteObjects.Add(new RouteObject { RouteId = id, ObjectId = gid, IsGroup = true });
        route.AutoAssign = auto;
        route.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.Ok(new { route.Id, objects = validObjects, groups = validGroups, autoAssign = auto });
    }

    private static async Task<IResult> BulkEnable([FromBody] RouteBulkEnableRequest req, AppDbContext db, RequestUser ru, PermissionService ps, TripGenerationService gen)
    {
        var routes = await db.Routes.Where(r => req.Ids.Contains(r.Id) && !r.IsDeleted).ToListAsync();
        foreach (var route in routes)
        {
            var perms = await ru.RequireDepotAsync(route.DepotId, p => p.RoutesEdit || p.IsAdmin);
            route.IsEnabled = req.Enabled;
            route.UpdatedAtUtc = DateTime.UtcNow;
        }
        await db.SaveChangesAsync();
        if (req.Enabled)
        {
            foreach (var depotId in routes.Select(r => r.DepotId).Distinct())
            {
                var depot = await db.Depots.AsNoTracking().FirstAsync(d => d.Id == depotId);
                var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
                await gen.GenerateTripsAsync(depotId, today);
                await gen.GenerateTripsAsync(depotId, today.AddDays(1));
            }
        }
        return Results.Ok(new { updated = routes.Count });
    }

    private static async Task<IResult> BulkBind([FromBody] RouteBulkBindRequest req, AppDbContext db, RequestUser ru)
    {
        var routes = await db.Routes.Where(r => req.RouteIds.Contains(r.Id) && !r.IsDeleted).ToListAsync();
        var objectIds = req.Objects ?? Array.Empty<string>();
        var groupIds = req.Groups ?? Array.Empty<string>();
        var validObjects = await db.TelemetryObjects.Where(o => objectIds.Contains(o.Id)).Select(o => o.Id).ToListAsync();
        var validGroups = await db.TelemetryGroups.Where(g => groupIds.Contains(g.Id)).Select(g => g.Id).ToListAsync();
        if (validObjects.Count != objectIds.Distinct().Count() || validGroups.Count != groupIds.Distinct().Count())
            return Results.Problem("Некоторые объекты или группы не найдены", statusCode: 400);
        foreach (var route in routes)
        {
            await ru.RequireDepotAsync(route.DepotId, p => p.ObjectsBind || p.IsAdmin);
            db.RouteObjects.RemoveRange(await db.RouteObjects.Where(o => o.RouteId == route.Id).ToListAsync());
            foreach (var oid in validObjects) db.RouteObjects.Add(new RouteObject { RouteId = route.Id, ObjectId = oid, IsGroup = false });
            foreach (var gid in validGroups) db.RouteObjects.Add(new RouteObject { RouteId = route.Id, ObjectId = gid, IsGroup = true });
            route.UpdatedAtUtc = DateTime.UtcNow;
        }
        await db.SaveChangesAsync();
        return Results.Ok(new { updated = routes.Count, objects = validObjects, groups = validGroups });
    }

    private static async Task<IResult> BulkDelete([FromBody] BulkIdsRequest req, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var deleted = 0;
        foreach (var id in req.Ids.Distinct())
        {
            var route = await db.Routes.FirstOrDefaultAsync(r => r.Id == id && !r.IsDeleted);
            if (route is null) continue;
            await ru.RequireDepotAsync(route.DepotId, p => p.RoutesEdit || p.IsAdmin);
            db.Trips.RemoveRange(await db.Trips.Where(t => t.RouteId == id && t.Date >= today && t.Status == TripStatus.Planned).ToListAsync());
            route.IsDeleted = true; route.IsEnabled = false; route.UpdatedAtUtc = DateTime.UtcNow;
            deleted++;
        }
        await db.SaveChangesAsync();
        return Results.Ok(new { deleted });
    }
}
