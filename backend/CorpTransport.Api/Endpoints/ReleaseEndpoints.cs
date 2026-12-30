using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record ReleaseRequest(string? Number, long? SchemeId, long[] ScheduleIds);
public record ReleaseObjectRequest(string? ObjectId);

public static class ReleaseEndpoints
{
    public static void MapReleaseEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1").RequireAuthorization();
        g.MapGet("/complex-routes", ListComplexRoutes);
        g.MapGet("/complex-routes/{number}/{type:int}/releases", ListReleases);
        g.MapPost("/complex-routes/{number}/{type:int}/releases", CreateRelease);
        g.MapPut("/releases/{id:long}", UpdateRelease);
        g.MapDelete("/releases/{id:long}", DeleteRelease);
        g.MapPut("/releases/{id:long}/object", AssignObject);
    }

    private static async Task<IResult> ListComplexRoutes(long depotId, int? type, string? search, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var perms = await ru.RequireDepotAsync(depotId, p => p.CanAccessRoutes);
        var acc = await ru.RequireAccountAsync();
        var visible = await ps.GetVisibleRouteIdsAsync(acc, depotId, perms);
        var routes = await db.Routes.AsNoTracking()
            .Where(r => r.DepotId == depotId && !r.IsDeleted && (perms.IsAdmin || perms.RouteGroupId == null || visible.Contains(r.Id)))
            .Include(r => r.Schedules)
            .Include(r => r.BoundObjects)
            .ToListAsync();
        if (type is int t) routes = routes.Where(r => r.TransportType == t).ToList();

        var releases = await db.Releases.AsNoTracking().Where(r => r.DepotId == depotId).ToListAsync();
        var result = routes.GroupBy(r => new { r.Number, r.TransportType })
            .Where(g => string.IsNullOrWhiteSpace(search) ||
                        g.Key.Number.ToLower().Contains(search.Trim().ToLower()) ||
                        g.Any(r => r.Name.ToLower().Contains(search.Trim().ToLower())))
            .Select(g => new ComplexRouteDto(
                g.Key.Number, g.Key.TransportType,
                g.Select(r => r.Id).ToList(),
                g.Select(r => r.Name).Distinct().ToList(),
                releases.Count(rel => rel.RouteNumber == g.Key.Number && rel.TransportType == g.Key.TransportType),
                g.Sum(r => r.Schedules.Count),
                g.SelectMany(r => r.BoundObjects).Select(o => o.ObjectId).Distinct().Count()))
            .OrderBy(x => x.TransportType).ThenBy(x => x.Number)
            .ToList();
        return Results.Ok(result);
    }

    private static async Task<ReleaseDto> ToDto(Release release, AppDbContext db)
    {
        // Load schedules through the release items to avoid duplicates and keep ordering.
        var scheduleIds = await db.ReleaseSchedules.Where(rs => rs.ReleaseId == release.Id)
            .OrderBy(rs => rs.ScheduleId).Select(rs => rs.ScheduleId).ToListAsync();
        var scheduleList = await db.Schedules.Include(s => s.Stops).Where(s => scheduleIds.Contains(s.Id)).ToListAsync();
        var schemeName = release.SchemeId is long sid
            ? await db.ActionSchemes.Where(x => x.Id == sid).Select(x => x.Name).FirstOrDefaultAsync() : null;
        string? objectName = null;
        if (!string.IsNullOrWhiteSpace(release.ObjectId))
            objectName = await db.TelemetryObjects.Where(x => x.Id == release.ObjectId).Select(x => x.Name).FirstOrDefaultAsync()
                         ?? await db.TelemetryGroups.Where(x => x.Id == release.ObjectId).Select(x => x.Name).FirstOrDefaultAsync();
        var ordered = scheduleIds.Select(id => scheduleList.FirstOrDefault(s => s.Id == id)).Where(s => s is not null).Cast<Schedule>().ToList();
        var dtos = new List<ScheduleDto>();
        foreach (var s in ordered)
        {
            var stopIds = s.Stops.Select(x => x.StopId).Distinct().ToList();
            var stops = await db.Stops.AsNoTracking().Where(x => stopIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
            dtos.Add(DtoMappers.ToScheduleDto(s, schemeName, objectName, stops));
        }
        return new ReleaseDto(release.Id, release.DepotId, release.Number, release.TransportType, release.RouteNumber,
            release.SchemeId, schemeName, release.ObjectId, objectName, dtos);
    }

    private static async Task<IResult> ListReleases(string number, int type, long depotId, long? schemeId, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(depotId, p => p.CanAccessRoutes);
        var releases = await db.Releases.AsNoTracking()
            .Where(r => r.DepotId == depotId && r.RouteNumber == number && r.TransportType == type &&
                        (schemeId == null || r.SchemeId == schemeId))
            .OrderBy(r => r.Id).ToListAsync();
        var result = new List<ReleaseDto>();
        foreach (var release in releases) result.Add(await ToDto(release, db));
        return Results.Ok(result);
    }

    private static async Task<(bool Ok, string? Error, List<Schedule> Schedules)> Validate(
        long depotId, string number, int type, long? schemeId, long[] scheduleIds, AppDbContext db, long? ignoreReleaseId)
    {
        var ids = scheduleIds.Distinct().ToList();
        if (ids.Count == 0) return (false, "Выберите минимум одно расписание", new List<Schedule>());
        var schedules = await db.Schedules.Include(s => s.Route).Include(s => s.Stops)
            .Where(s => ids.Contains(s.Id)).ToListAsync();
        if (schedules.Count != ids.Count) return (false, "Некоторые расписания не найдены", new List<Schedule>());
        if (schedules.Any(s => s.Route is null || s.Route.IsDeleted || s.Route.DepotId != depotId ||
                               s.Route.Number != number || s.Route.TransportType != type))
            return (false, "Расписания должны принадлежать маршрутам этого комплексного маршрута", new List<Schedule>());
        if (schedules.Any(s => s.Type == "relative"))
            return (false, "Выпуски недоступны для относительных расписаний", new List<Schedule>());

        var distinctSchemes = schedules.Select(s => s.SchemeId).Distinct().ToList();
        if (schemeId is long sid)
        {
            if (schedules.Any(s => s.SchemeId != sid))
                return (false, "Все расписания выпуска должны иметь указанную схему действия", new List<Schedule>());
        }
        else if (distinctSchemes.Count > 1)
        {
            return (false, "У выбранных расписаний разные схемы действия. Выберите единую схему", new List<Schedule>());
        }

        var busy = await db.ReleaseSchedules.Include(rs => rs.Release)
            .Where(rs => ids.Contains(rs.ScheduleId) && (ignoreReleaseId == null || rs.ReleaseId != ignoreReleaseId))
            .Select(rs => rs.ScheduleId).ToListAsync();
        if (busy.Count > 0) return (false, "Одно расписание может входить только в один выпуск", new List<Schedule>());

        var intervals = schedules.Select(s =>
        {
            var rows = s.Stops.OrderBy(x => x.Position).ToList();
            var start = rows.Count == 0 ? 0 : rows.Min(x => x.TimeMinutes + x.DayOffset * 1440);
            var end = rows.Count == 0 ? 0 : rows.Max(x => x.TimeMinutes + x.DayOffset * 1440);
            return (s.Id, Start: start, End: end);
        }).OrderBy(x => x.Start).ToList();
        for (int i = 1; i < intervals.Count; i++)
        {
            if (intervals[i].Start < intervals[i - 1].End)
                return (false, "Расписания выпуска пересекаются по времени", new List<Schedule>());
        }
        return (true, null, schedules.OrderBy(s => s.Stops.Min(x => x.TimeMinutes + x.DayOffset * 1440)).ToList());
    }

    private static async Task<IResult> CreateRelease(string number, int type, long depotId, [FromBody] ReleaseRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(depotId, p => p.RoutesEdit || p.IsAdmin);
        if (string.IsNullOrWhiteSpace(req.Number) || req.Number.Length > 8)
            return Results.Problem("Номер выпуска обязателен и не длиннее 8 символов", statusCode: 400);
        if (await db.Releases.AnyAsync(r => r.DepotId == depotId && r.RouteNumber == number && r.TransportType == type && r.Number == req.Number))
            return Results.Problem("Выпуск с таким номером уже существует для этого комплексного маршрута", statusCode: 409);
        var (ok, error, schedules) = await Validate(depotId, number, type, req.SchemeId, req.ScheduleIds, db, null);
        if (!ok) return Results.Problem(error!, statusCode: 400);
        var release = new Release
        {
            DepotId = depotId, Number = req.Number.Trim(), TransportType = type, RouteNumber = number,
            SchemeId = req.SchemeId ?? schedules.Select(s => s.SchemeId).Distinct().FirstOrDefault()
        };
        release.Schedules = schedules.Select(s => new ReleaseSchedule { ScheduleId = s.Id }).ToList();
        db.Releases.Add(release);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/releases/{release.Id}", await ToDto(release, db));
    }

    private static async Task<IResult> UpdateRelease(long id, [FromBody] ReleaseRequest req, AppDbContext db, RequestUser ru)
    {
        var release = await db.Releases.Include(r => r.Schedules).FirstOrDefaultAsync(r => r.Id == id);
        if (release is null) return Results.NotFound();
        await ru.RequireDepotAsync(release.DepotId, p => p.RoutesEdit || p.IsAdmin);
        var number = string.IsNullOrWhiteSpace(req.Number) ? release.Number : req.Number!;
        var (ok, error, schedules) = await Validate(release.DepotId, release.RouteNumber, release.TransportType,
            req.SchemeId, req.ScheduleIds, db, id);
        if (!ok) return Results.Problem(error!, statusCode: 400);
        release.Number = number;
        release.SchemeId = req.SchemeId;
        db.ReleaseSchedules.RemoveRange(release.Schedules);
        release.Schedules = schedules.Select(s => new ReleaseSchedule { ReleaseId = id, ScheduleId = s.Id }).ToList();
        db.ReleaseSchedules.AddRange(release.Schedules);
        await db.SaveChangesAsync();
        return Results.Ok(await ToDto(release, db));
    }

    private static async Task<IResult> DeleteRelease(long id, AppDbContext db, RequestUser ru)
    {
        var release = await db.Releases.FirstOrDefaultAsync(r => r.Id == id);
        if (release is null) return Results.NotFound();
        await ru.RequireDepotAsync(release.DepotId, p => p.RoutesEdit || p.IsAdmin);
        db.Releases.Remove(release);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> AssignObject(long id, [FromBody] ReleaseObjectRequest req, AppDbContext db, RequestUser ru)
    {
        var release = await db.Releases.FirstOrDefaultAsync(r => r.Id == id);
        if (release is null) return Results.NotFound();
        await ru.RequireDepotAsync(release.DepotId, p => p.Trips || p.IsAdmin);
        if (!string.IsNullOrWhiteSpace(req.ObjectId) &&
            !await db.TelemetryObjects.AnyAsync(o => o.Id == req.ObjectId) &&
            !await db.TelemetryGroups.AnyAsync(g => g.Id == req.ObjectId))
            return Results.Problem("Объект не найден", statusCode: 400);
        release.ObjectId = string.IsNullOrWhiteSpace(req.ObjectId) ? null : req.ObjectId;
        var trips = await db.Trips.Where(t => t.ReleaseId == id).ToListAsync();
        foreach (var trip in trips) trip.ObjectId = release.ObjectId;
        await db.SaveChangesAsync();
        return Results.Ok(new { release.Id, release.ObjectId, updatedTrips = trips.Count });
    }
}
