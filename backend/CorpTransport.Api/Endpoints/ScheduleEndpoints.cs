using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record ScheduleStopDtoInput(long StopId, int TimeMinutes, int DayOffset, bool IsMandatory = false);
public record ScheduleRequest(
    string? Type, long? SchemeId, string? ObjectId, int? RelativePeriodMinutes,
    ScheduleStopDtoInput[]? Stops, int? StartTimeMinutes);
public record ScheduleBulkUpdateRequest(long[] Ids, long? SchemeId, string? ObjectId);
public record ScheduleBulkDeleteRequest(long[] Ids);
public record ScheduleCopyRequest(long ScheduleId, int? OffsetMinutes);
public record SchedulePreviewRequest(long DepotId, long[]? StopIds, long? RouteId, int? StartMinutes);
public record ScheduleObjectRequest(string? ObjectId);

public static class ScheduleEndpoints
{
    public static void MapScheduleEndpoints(this WebApplication app)
    {
        var r = app.MapGroup("/api/v1/routes/{routeId:long}/schedules").RequireAuthorization();
        r.MapGet("", List);
        r.MapPost("", Create);
        r.MapPost("/copy", Copy);

        var s = app.MapGroup("/api/v1/schedules").RequireAuthorization();
        s.MapPut("/{id:long}", Update);
        s.MapDelete("/{id:long}", Delete);
        s.MapPut("/{id:long}/object", SetObject);
        s.MapPost("/bulk-update", BulkUpdate);
        s.MapPost("/bulk-delete", BulkDelete);
        s.MapPost("/preview", Preview);
    }

    private static async Task<(Route Route, EffectivePermissions Perms)> Access(long routeId, AppDbContext db, RequestUser ru, bool edit)
    {
        var route = await db.Routes.Include(x => x.Stops).ThenInclude(x => x.Stop)
            .Include(x => x.Schedules).ThenInclude(x => x.Stops)
            .FirstOrDefaultAsync(x => x.Id == routeId && !x.IsDeleted);
        if (route is null) throw new ApiException("Маршрут не найден", 404);
        var perms = await ru.RequireDepotAsync(route.DepotId, p => edit ? (p.RoutesEdit || p.IsAdmin) : p.CanAccessRoutes);
        return (route, perms);
    }

    private static async Task<(Route Route, EffectivePermissions Perms)> AccessSchedule(long id, AppDbContext db, RequestUser ru, bool edit)
    {
        var schedule = await db.Schedules.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        if (schedule is null) throw new ApiException("Расписание не найдено", 404);
        var route = await db.Routes.Include(x => x.Stops).ThenInclude(x => x.Stop)
            .Include(x => x.Schedules).ThenInclude(x => x.Stops)
            .FirstOrDefaultAsync(x => x.Id == schedule.RouteId);
        if (route is null) throw new ApiException("Маршрут не найден", 404);
        var perms = await ru.RequireDepotAsync(route.DepotId, p => edit ? (p.RoutesEdit || p.IsAdmin) : p.CanAccessRoutes);
        return (route, perms);
    }

    private static async Task<ScheduleDto> Map(Schedule schedule, AppDbContext db)
    {
        var schemeName = schedule.SchemeId is long sid
            ? await db.ActionSchemes.Where(x => x.Id == sid).Select(x => x.Name).FirstOrDefaultAsync() : null;
        string? objectName = null;
        if (!string.IsNullOrWhiteSpace(schedule.ObjectId))
        {
            objectName = await db.TelemetryObjects.Where(x => x.Id == schedule.ObjectId).Select(x => x.Name).FirstOrDefaultAsync()
                         ?? await db.TelemetryGroups.Where(x => x.Id == schedule.ObjectId).Select(x => x.Name).FirstOrDefaultAsync();
        }
        var stopIds = schedule.Stops.Select(x => x.StopId).Distinct().ToList();
        var stops = await db.Stops.AsNoTracking().Where(x => stopIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        return DtoMappers.ToScheduleDto(schedule, schemeName, objectName, stops);
    }

    private static async Task<IResult> List(long routeId, long? schemeId, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await Access(routeId, db, ru, false);
        var schedules = route.Schedules.Where(x => schemeId is null || x.SchemeId == schemeId).ToList();
        var result = new List<ScheduleDto>();
        foreach (var schedule in schedules) result.Add(await Map(schedule, db));
        result = result.OrderBy(x => x.Stops.Count == 0 ? int.MaxValue : x.Stops.Min(s => s.TimeMinutes + s.DayOffset * 1440)).ToList();
        return Results.Ok(result);
    }

    private static async Task<List<ScheduleStopInput>> BuildRows(ScheduleRequest req, Route route, bool isRelative, AppDbContext db)
    {
        var routeStops = route.Stops.OrderBy(x => x.Position).Select(x => x.StopId).ToList();
        if (req.Stops is not null)
        {
            if (req.Stops.Length != routeStops.Count)
                throw new ApiException("Количество строк расписания должно совпадать с количеством остановок маршрута", 400);
            var list = new List<ScheduleStopInput>();
            for (int i = 0; i < req.Stops.Length; i++)
            {
                if (req.Stops[i].StopId != routeStops[i])
                    throw new ApiException("Порядок остановок расписания не совпадает с маршрутом", 400);
                list.Add(new ScheduleStopInput(req.Stops[i].StopId, req.Stops[i].TimeMinutes, req.Stops[i].DayOffset, req.Stops[i].IsMandatory));
            }
            return list;
        }

        var stops = await db.Stops.Where(s => routeStops.Contains(s.Id)).ToDictionaryAsync(s => s.Id);
        var start = isRelative ? 0 : req.StartTimeMinutes ?? 0;
        return ScheduleRules.EstimateTimes(routeStops, stops, start);
    }

    private static async Task<IResult> Create(long routeId, [FromBody] ScheduleRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await Access(routeId, db, ru, true);
        var depot = await db.Depots.FirstAsync(x => x.Id == route.DepotId);
        var type = req.Type == "relative" ? "relative" : "time";
        var schedule = new Schedule
        {
            RouteId = routeId, Type = type, SchemeId = req.SchemeId, ObjectId = req.ObjectId,
            RelativePeriodMinutes = req.RelativePeriodMinutes
        };
        if (req.SchemeId is long schId && !await db.ActionSchemes.AnyAsync(x => x.Id == schId && x.DepotId == route.DepotId))
            return Results.Problem("Схема действия не найдена в депо", statusCode: 400);
        if (!string.IsNullOrWhiteSpace(req.ObjectId) &&
            !await db.TelemetryObjects.AnyAsync(x => x.Id == req.ObjectId) &&
            !await db.TelemetryGroups.AnyAsync(x => x.Id == req.ObjectId))
            return Results.Problem("Объект не найден", statusCode: 400);

        var rows = await BuildRows(req, route, type == "relative", db);
        var errors = ScheduleRules.ValidateNewSchedule(schedule, route, depot, rows, route.Schedules);
        if (errors.Count > 0) return Results.Problem(string.Join("; ", errors), statusCode: 400);
        if (rows.Count >= 2) rows[^1] = rows[^1] with { IsMandatory = true };

        schedule.Stops = rows.Select((r, i) => new ScheduleStop
        {
            StopId = r.StopId, Position = i, TimeMinutes = r.TimeMinutes,
            DayOffset = r.DayOffset, IsMandatory = i == 0 || i == rows.Count - 1
        }).ToList();
        db.Schedules.Add(schedule);
        await db.SaveChangesAsync();
        var full = await db.Schedules.Include(x => x.Stops).FirstAsync(x => x.Id == schedule.Id);
        return Results.Created($"/api/v1/schedules/{schedule.Id}", await Map(full, db));
    }

    private static async Task<IResult> Update(long id, [FromBody] ScheduleRequest req, AppDbContext db, RequestUser ru)
    {
        var schedule = await db.Schedules.Include(x => x.Stops).FirstOrDefaultAsync(x => x.Id == id);
        if (schedule is null) return Results.NotFound();
        var (route, _) = await AccessSchedule(id, db, ru, true);
        var depot = await db.Depots.FirstAsync(x => x.Id == route.DepotId);
        var type = req.Type is "relative" or "time" ? req.Type : schedule.Type;
        schedule.Type = type;
        if (req.SchemeId == 0) schedule.SchemeId = null;
        else if (req.SchemeId is long schemeId)
        {
            if (!await db.ActionSchemes.AnyAsync(x => x.Id == schemeId && x.DepotId == route.DepotId))
                return Results.Problem("Схема действия не найдена в депо", statusCode: 400);
            schedule.SchemeId = schemeId;
        }
        if (req.ObjectId is not null) schedule.ObjectId = string.IsNullOrWhiteSpace(req.ObjectId) ? null : req.ObjectId;
        if (req.RelativePeriodMinutes is int period) schedule.RelativePeriodMinutes = period;

        List<ScheduleStopInput> rows;
        if (req.Stops is not null)
            rows = await BuildRows(req, route, type == "relative", db);
        else
            rows = schedule.Stops.OrderBy(x => x.Position).Select(x => new ScheduleStopInput(x.StopId, x.TimeMinutes, x.DayOffset, x.IsMandatory)).ToList();

        var errors = ScheduleRules.ValidateNewSchedule(schedule, route, depot, rows, route.Schedules, ignoreSelf: true);
        if (errors.Count > 0) return Results.Problem(string.Join("; ", errors), statusCode: 400);
        if (rows.Count >= 2) rows[^1] = rows[^1] with { IsMandatory = true };

        db.ScheduleStops.RemoveRange(schedule.Stops);
        schedule.Stops.Clear();
        for (int i = 0; i < rows.Count; i++)
            schedule.Stops.Add(new ScheduleStop
            {
                StopId = rows[i].StopId, Position = i, TimeMinutes = rows[i].TimeMinutes,
                DayOffset = rows[i].DayOffset, IsMandatory = i == 0 || i == rows.Count - 1
            });
        await db.SaveChangesAsync();
        var full = await db.Schedules.Include(x => x.Stops).FirstAsync(x => x.Id == id);
        return Results.Ok(await Map(full, db));
    }

    private static async Task<IResult> Delete(long id, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await AccessSchedule(id, db, ru, true);
        var schedule = await db.Schedules.FirstOrDefaultAsync(x => x.Id == id);
        if (schedule is null) return Results.NotFound();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        db.Trips.RemoveRange(await db.Trips.Where(t => t.ScheduleId == id && t.Date >= today && t.Status == TripStatus.Planned).ToListAsync());
        var releaseIds = await db.ReleaseSchedules.Where(x => x.ScheduleId == id).Select(x => x.ReleaseId).ToListAsync();
        db.Schedules.Remove(schedule);
        await db.SaveChangesAsync();
        if (releaseIds.Count > 0)
        {
            var empty = await db.Releases.Include(x => x.Schedules).Where(x => releaseIds.Contains(x.Id) && x.Schedules.Count == 0).ToListAsync();
            db.Releases.RemoveRange(empty);
            await db.SaveChangesAsync();
        }
        return Results.NoContent();
    }

    private static async Task<IResult> Copy(long routeId, [FromBody] ScheduleCopyRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await Access(routeId, db, ru, true);
        var source = route.Schedules.FirstOrDefault(x => x.Id == req.ScheduleId);
        if (source is null) return Results.NotFound();
        var depot = await db.Depots.FirstAsync(x => x.Id == route.DepotId);
        var offset = req.OffsetMinutes ?? 10;
        var schedule = new Schedule
        {
            RouteId = routeId, Type = source.Type, SchemeId = source.SchemeId, ObjectId = source.ObjectId,
            RelativePeriodMinutes = source.RelativePeriodMinutes
        };
        var rows = source.Stops.OrderBy(x => x.Position).Select(x =>
        {
            var abs = x.TimeMinutes + x.DayOffset * 1440 + offset;
            return new ScheduleStopInput(x.StopId, abs % 1440, abs / 1440, x.IsMandatory);
        }).ToList();
        var errors = ScheduleRules.ValidateNewSchedule(schedule, route, depot, rows, route.Schedules);
        if (errors.Count > 0) return Results.Problem(string.Join("; ", errors), statusCode: 400);
        schedule.Stops = rows.Select((r, i) => new ScheduleStop
        {
            StopId = r.StopId, Position = i, TimeMinutes = r.TimeMinutes,
            DayOffset = r.DayOffset, IsMandatory = i == 0 || i == rows.Count - 1
        }).ToList();
        db.Schedules.Add(schedule);
        await db.SaveChangesAsync();
        var full = await db.Schedules.Include(x => x.Stops).FirstAsync(x => x.Id == schedule.Id);
        return Results.Created($"/api/v1/schedules/{schedule.Id}", await Map(full, db));
    }

    private static async Task<IResult> SetObject(long id, [FromBody] ScheduleObjectRequest req, AppDbContext db, RequestUser ru)
    {
        var (route, _) = await AccessSchedule(id, db, ru, false);
        await ru.RequireDepotAsync(route.DepotId, p => p.Trips || p.RoutesEdit || p.IsAdmin);
        var schedule = await db.Schedules.FirstOrDefaultAsync(x => x.Id == id);
        if (schedule is null) return Results.NotFound();
        schedule.ObjectId = string.IsNullOrWhiteSpace(req.ObjectId) ? null : req.ObjectId;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var trips = await db.Trips.Where(t => t.ScheduleId == id && t.Date >= today && t.Status == TripStatus.Planned).ToListAsync();
        foreach (var trip in trips) trip.ObjectId = schedule.ObjectId;
        await db.SaveChangesAsync();
        var full = await db.Schedules.Include(x => x.Stops).FirstAsync(x => x.Id == id);
        return Results.Ok(await Map(full, db));
    }

    private static async Task<IResult> BulkUpdate([FromBody] ScheduleBulkUpdateRequest req, AppDbContext db, RequestUser ru)
    {
        var schedules = await db.Schedules.Include(x => x.Route).Where(x => req.Ids.Contains(x.Id)).ToListAsync();
        foreach (var group in schedules.GroupBy(x => x.Route!.DepotId))
        {
            await ru.RequireDepotAsync(group.Key, p => p.RoutesEdit || p.IsAdmin);
        }
        if (req.SchemeId is long schId && schId > 0)
        {
            var depotId = schedules.FirstOrDefault()?.Route?.DepotId;
            if (depotId is null || !await db.ActionSchemes.AnyAsync(x => x.Id == schId && x.DepotId == depotId))
                return Results.Problem("Схема действия не найдена в депо", statusCode: 400);
        }
        foreach (var schedule in schedules)
        {
            if (req.SchemeId == 0) schedule.SchemeId = null;
            else if (req.SchemeId is long schemeId) schedule.SchemeId = schemeId;
            if (req.ObjectId is not null) schedule.ObjectId = string.IsNullOrWhiteSpace(req.ObjectId) ? null : req.ObjectId;
        }
        await db.SaveChangesAsync();
        return Results.Ok(new { updated = schedules.Count });
    }

    private static async Task<IResult> BulkDelete([FromBody] ScheduleBulkDeleteRequest req, AppDbContext db, RequestUser ru)
    {
        var schedules = await db.Schedules.Where(x => req.Ids.Contains(x.Id)).ToListAsync();
        foreach (var group in schedules.GroupBy(x => x.RouteId))
        {
            var depotId = await db.Routes.Where(r => r.Id == group.Key).Select(r => r.DepotId).FirstOrDefaultAsync();
            await ru.RequireDepotAsync(depotId, p => p.RoutesEdit || p.IsAdmin);
        }
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        db.Trips.RemoveRange(await db.Trips.Where(t => t.ScheduleId != null && req.Ids.Contains(t.ScheduleId.Value) && t.Date >= today && t.Status == TripStatus.Planned).ToListAsync());
        var releaseIds = await db.ReleaseSchedules.Where(x => req.Ids.Contains(x.ScheduleId)).Select(x => x.ReleaseId).ToListAsync();
        db.Schedules.RemoveRange(schedules);
        await db.SaveChangesAsync();
        if (releaseIds.Count > 0)
        {
            var empty = await db.Releases.Include(x => x.Schedules).Where(x => releaseIds.Contains(x.Id) && x.Schedules.Count == 0).ToListAsync();
            db.Releases.RemoveRange(empty);
            await db.SaveChangesAsync();
        }
        return Results.Ok(new { deleted = schedules.Count });
    }

    private static async Task<IResult> Preview([FromBody] SchedulePreviewRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(req.DepotId, p => p.CanAccessRoutes);
        var ids = req.StopIds?.ToList() ?? new List<long>();
        if (req.RouteId is long rid)
        {
            var route = await db.Routes.Include(x => x.Stops).FirstOrDefaultAsync(x => x.Id == rid && !x.IsDeleted);
            if (route is null) return Results.NotFound();
            ids = route.Stops.OrderBy(x => x.Position).Select(x => x.StopId).ToList();
        }
        if (ids.Count == 0) return Results.Problem("Не указаны остановки", statusCode: 400);
        var stops = await db.Stops.Where(s => ids.Contains(s.Id)).ToDictionaryAsync(s => s.Id);
        var rows = ScheduleRules.EstimateTimes(ids, stops, req.StartMinutes ?? 0);
        return Results.Ok(new
        {
            stops = rows.Select(r => new { r.StopId, r.TimeMinutes, r.DayOffset, time = DtoMappers.ScheduleTime(r.TimeMinutes, r.DayOffset) }),
            durationMinutes = rows.Count == 0 ? 0 : rows[^1].TimeMinutes + rows[^1].DayOffset * 1440 - (rows[0].TimeMinutes + rows[0].DayOffset * 1440)
        });
    }
}
