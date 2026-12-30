using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public static class TrackingEndpoints
{
    public static void MapTrackingEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/tracking").RequireAuthorization();
        g.MapGet("/live", Live);
        g.MapGet("/trip/{id:long}", TripScheme);
        g.MapGet("/trip/{id:long}/track", TripTrack);

        var n = app.MapGroup("/api/v1/notifications").RequireAuthorization();
        n.MapGet("", ListNotifications);
        n.MapPut("/{id:long}/read", ReadNotification);
        n.MapPost("/read-all", ReadAll);
    }

    private static async Task<(Trip Trip, Account Account, EffectivePermissions Perms)> AccessTrip(long id, AppDbContext db, RequestUser ru)
    {
        var trip = await db.Trips
            .Include(t => t.Route)
            .Include(t => t.Stops).ThenInclude(s => s.Stop)
            .Include(t => t.Events).ThenInclude(e => e.Stop)
            .FirstOrDefaultAsync(t => t.Id == id);
        if (trip is null) throw new ApiException("Рейс не найден", 404);
        var account = await ru.RequireAccountAsync();
        var perms = await ru.RequireDepotAsync(trip.DepotId, p => p.Tracking || p.IsAdmin);
        return (trip, account, perms);
    }

    private static async Task<Dictionary<string, string>> Names(AppDbContext db) => await TripEndpoints.ObjectNames(db);

    private static async Task<IResult> Live(long depotId, AppDbContext db, RequestUser ru)
    {
        var perms = await ru.RequireDepotAsync(depotId, p => p.Tracking || p.IsAdmin);
        var account = await ru.RequireAccountAsync();
        var settings = await db.UserSettings.AsNoTracking().FirstOrDefaultAsync(x => x.AccountId == account.Id);
        var threshold = settings?.DeviationMinutes ?? 5;
        var stale = settings?.StaleMinutes ?? 10;
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == depotId);
        if (depot is null) return Results.NotFound();
        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        var now = DateTime.UtcNow;

        var trips = await db.Trips
            .Include(t => t.Route)
            .Include(t => t.Stops)
            .Where(t => t.DepotId == depotId && t.Date == today && t.Status == TripStatus.Active)
            .ToListAsync();
        var names = await Names(db);
        var objects = await db.TelemetryObjects.AsNoTracking().ToDictionaryAsync(o => o.Id, o => o);

        var live = new List<LiveTripDto>();
        foreach (var trip in trips)
        {
            var ordered = trip.Stops.OrderBy(s => s.Position).ToList();
            var lastVisited = ordered.LastOrDefault(s => s.ActualEntryUtc != null);
            var next = ordered.FirstOrDefault(s => s.Status == "pending");
            double? deviation = lastVisited?.DeviationMinutes;
            var visited = ordered.Count(s => s.Status == "visited");
            var noShow = visited == 0 && now > trip.PlannedStartUtc.AddMinutes(3);
            var status = string.IsNullOrEmpty(trip.ObjectId) ? "noobject"
                : noShow ? "noshow"
                : deviation is double d && d > threshold ? "late"
                : deviation is double d2 && d2 < -threshold ? "ahead"
                : "ok";
            objects.TryGetValue(trip.ObjectId ?? "", out var obj);
            var isStale = obj?.LastSeenAtUtc is null || (now - obj.LastSeenAtUtc.Value).TotalMinutes > stale;
            live.Add(new LiveTripDto(
                TripEndpoints.ToDto(trip, names, new HashSet<long>()), status,
                next?.StopId, next?.StopId is long nid ? ordered.FirstOrDefault(s => s.StopId == nid)?.Stop?.Name : null,
                isStale, obj?.LastLat, obj?.LastLon, obj?.LastSpeed, obj?.LastSeenAtUtc));
        }

        var summary = new TrackingSummaryDto(
            live.Count, live.Count(x => x.TrackingStatus == "late"), live.Count(x => x.TrackingStatus == "ahead"),
            live.Count(x => x.TrackingStatus == "noshow"), live.Count(x => x.TrackingStatus == "noobject"),
            live.Count(x => x.TrackingStatus == "ok"));
        return Results.Ok(new { generatedAtUtc = now, deviationThresholdMinutes = threshold, staleMinutes = stale, live, summary });
    }

    private static async Task<IResult> TripScheme(long id, AppDbContext db, RequestUser ru)
    {
        var (trip, account, _) = await AccessTrip(id, db, ru);
        var settings = await db.UserSettings.AsNoTracking().FirstOrDefaultAsync(x => x.AccountId == account.Id);
        var names = await Names(db);
        var stops = trip.Stops.OrderBy(s => s.Position).Select(s => new TripStopDto(
            s.Id, s.Position, s.StopId, s.Stop?.Name ?? "?", s.PlannedUtc, s.ActualEntryUtc, s.ActualExitUtc,
            s.DeviationMinutes is double d ? Math.Round(d, 1) : null, s.Status, s.IsFirst, s.IsLast,
            s.Stop?.Lat ?? 0, s.Stop?.Lon ?? 0)).ToList();
        var events = trip.Events.OrderBy(e => e.TimestampUtc).Select(e => new TripEventDto(
            e.Id, e.Tp, e.StopId, e.Stop?.Name, e.TimestampUtc, e.Message, e.ObjectId)).ToList();
        var obj = trip.ObjectId is null ? null : await db.TelemetryObjects.AsNoTracking().FirstOrDefaultAsync(o => o.Id == trip.ObjectId);
        return Results.Ok(new
        {
            trip = TripEndpoints.ToDto(trip, names, new HashSet<long>()),
            stops, events,
            position = obj is null ? null : new { obj.LastLat, obj.LastLon, obj.LastSpeed, obj.LastSeenAtUtc },
            deviationMinutes = settings?.DeviationMinutes ?? 5,
            staleMinutes = settings?.StaleMinutes ?? 10
        });
    }

    private static async Task<IResult> TripTrack(long id, AppDbContext db, RequestUser ru)
    {
        await AccessTrip(id, db, ru);
        var messages = await db.TelemetryMessages.AsNoTracking()
            .Where(m => m.TripId == id).OrderBy(m => m.TimestampUtc).Take(20000)
            .Select(m => new { m.TimestampUtc, m.Lat, m.Lon, m.Speed, m.Course })
            .ToListAsync();
        return Results.Ok(messages);
    }

    private static async Task<IResult> ListNotifications(AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var me = await ru.BuildMeAsync(account);
        var depotIds = me.Depots.Select(d => d.Id).ToList();
        var list = await db.Notifications.AsNoTracking()
            .Where(n => depotIds.Contains(n.DepotId) && (n.AccountId == null || n.AccountId == account.Id))
            .OrderByDescending(n => n.CreatedAtUtc).Take(200).ToListAsync();
        return Results.Ok(list.Select(n => new NotificationDto(n.Id, n.DepotId, n.TripId, n.Type, n.Title, n.Message, n.IsRead, n.CreatedAtUtc)));
    }

    private static async Task<IResult> ReadNotification(long id, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var me = await ru.BuildMeAsync(account);
        var notification = await db.Notifications.FirstOrDefaultAsync(n => n.Id == id);
        if (notification is null) return Results.NotFound();
        if (!me.Depots.Any(d => d.Id == notification.DepotId)) return Results.Forbid();
        if (notification.AccountId is long aid && aid != account.Id) return Results.Forbid();
        notification.IsRead = true;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> ReadAll(AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var me = await ru.BuildMeAsync(account);
        var depotIds = me.Depots.Select(d => d.Id).ToList();
        var list = await db.Notifications.Where(n =>
            !n.IsRead && depotIds.Contains(n.DepotId) && (n.AccountId == null || n.AccountId == account.Id)).ToListAsync();
        foreach (var n in list) n.IsRead = true;
        await db.SaveChangesAsync();
        return Results.Ok(new { read = list.Count });
    }
}
