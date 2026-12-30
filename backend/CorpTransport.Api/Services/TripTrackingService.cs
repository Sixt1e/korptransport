using CorpTransport.Api.Data;
using CorpTransport.Api.Hubs;
using CorpTransport.Api.Models;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace CorpTransport.Api.Services;

public class TripTrackingService(
    AppDbContext db,
    IHubContext<TrackingHub> trackingHub,
    IHubContext<LocatorHub> locatorHub,
    IMemoryCache cache,
    WebhookService webhooks,
    ILogger<TripTrackingService> log)
{
    /// <summary>
    /// Replays stops that should already have been visited according to the simulated clock.
    /// Used when a trip was activated before the simulator had a chance to observe it.
    /// </summary>
    public async Task CatchUpAsync(long tripId, DateTime effectiveNow, double delayMinutes)
    {
        var trip = await db.Trips.Include(t => t.Route).Include(t => t.Stops).ThenInclude(s => s.Stop)
            .FirstOrDefaultAsync(t => t.Id == tripId);
        if (trip is null || trip.Status is TripStatus.Cancelled or TripStatus.Completed) return;

        var ordered = trip.Stops.OrderBy(s => s.Position).ToList();
        var visitedAny = false;
        foreach (var stop in ordered.Where(s => s.Status == "pending" && s.PlannedUtc is not null &&
                                                s.PlannedUtc.Value.AddMinutes(delayMinutes) <= effectiveNow))
        {
            stop.Status = "visited";
            stop.ActualEntryUtc = stop.PlannedUtc!.Value.AddMinutes(delayMinutes);
            stop.DeviationMinutes = delayMinutes;
            stop.ActualExitUtc = stop.ActualEntryUtc.Value.AddMinutes(1);
            visitedAny = true;
            db.TripEvents.Add(new TripEvent
            {
                TripId = trip.Id, Tp = 32, StopId = stop.StopId,
                TimestampUtc = stop.ActualEntryUtc.Value, ObjectId = trip.ObjectId,
                Message = $"Вход в геозону «{stop.Stop?.Name}»"
            });
            db.TripEvents.Add(new TripEvent
            {
                TripId = trip.Id, Tp = 128, StopId = stop.StopId,
                TimestampUtc = stop.ActualExitUtc.Value, ObjectId = trip.ObjectId,
                Message = $"Выход из геозоны «{stop.Stop?.Name}»"
            });
        }
        if (!visitedAny) return;
        if (trip.StartedAtUtc is null)
        {
            var first = ordered.FirstOrDefault(s => s.Status == "visited");
            trip.StartedAtUtc = first?.ActualEntryUtc ?? DateTime.UtcNow;
            var evt = new TripEvent
            {
                TripId = trip.Id, Tp = 1, StopId = first?.StopId,
                TimestampUtc = trip.StartedAtUtc.Value, ObjectId = trip.ObjectId, Message = "Начало рейса"
            };
            db.TripEvents.Add(evt);
        }
        if (trip.Status == TripStatus.Planned) trip.Status = TripStatus.Active;
        await db.SaveChangesAsync();
    }

    public async Task ProcessMessageAsync(TelemetryMessage msg)
    {
        var obj = await db.TelemetryObjects.FirstOrDefaultAsync(x => x.Id == msg.ObjectId);
        if (obj is not null)
        {
            obj.LastLat = msg.Lat;
            obj.LastLon = msg.Lon;
            obj.LastSpeed = msg.Speed;
            obj.LastSeenAtUtc = msg.TimestampUtc;
        }

        if (msg.TripId is null)
        {
            await db.SaveChangesAsync();
            return;
        }

        var trip = await db.Trips
            .Include(t => t.Route)
            .Include(t => t.Stops).ThenInclude(s => s.Stop)
            .FirstOrDefaultAsync(t => t.Id == msg.TripId);
        if (trip is null || trip.Status is TripStatus.Cancelled or TripStatus.Completed)
        {
            await db.SaveChangesAsync();
            return;
        }

        var ordered = trip.Stops.OrderBy(s => s.Position).ToList();
        var pending = ordered.Where(s => s.Status == "pending").ToList();
        var events = new List<(int Tp, long? StopId)>();
        var newlySkipped = new List<TripStop>();

        int containing = -1;
        for (int i = 0; i < pending.Count; i++)
        {
            var stop = pending[i].Stop;
            if (stop is not null && GeoTools.Contains(stop, msg.Lat, msg.Lon))
            {
                containing = i;
                break;
            }
        }

        if (containing > 0)
        {
            for (int i = 0; i < containing; i++)
            {
                MarkSkipped(trip, pending[i], msg, events);
                newlySkipped.Add(pending[i]);
            }
        }

        if (containing >= 0)
        {
            var stop = pending[containing];
            stop.Status = "visited";
            stop.ActualEntryUtc = msg.TimestampUtc;
            if (stop.PlannedUtc is DateTime planned)
                stop.DeviationMinutes = Math.Round((msg.TimestampUtc - planned).TotalMinutes, 1);
            if (trip.StartedAtUtc is null)
            {
                trip.StartedAtUtc = msg.TimestampUtc;
                trip.Status = TripStatus.Active;
                events.Add((1, stop.StopId));
            }
            events.Add((32, stop.StopId));
            db.TripEvents.Add(new TripEvent
            {
                TripId = trip.Id, Tp = 32, StopId = stop.StopId, TimestampUtc = msg.TimestampUtc,
                ObjectId = msg.ObjectId, Message = $"Вход в геозону «{stop.Stop?.Name}»"
            });
            if (trip.Status == TripStatus.Planned) trip.Status = TripStatus.Active;
        }

        // Close the geofence of the last visited stop once the object has left it.
        var lastVisited = ordered.LastOrDefault(s => s.Status == "visited" && s.ActualExitUtc == null);
        if (lastVisited?.Stop is not null && !GeoTools.Contains(lastVisited.Stop, msg.Lat, msg.Lon))
        {
            lastVisited.ActualExitUtc = msg.TimestampUtc;
            events.Add((128, lastVisited.StopId));
            db.TripEvents.Add(new TripEvent
            {
                TripId = trip.Id, Tp = 128, StopId = lastVisited.StopId, TimestampUtc = msg.TimestampUtc,
                ObjectId = msg.ObjectId, Message = $"Выход из геозоны «{lastVisited.Stop.Name}»"
            });
        }

        if (ordered.All(s => s.Status != "pending"))
        {
            foreach (var stop in ordered.Where(s => s.Status == "visited" && s.ActualExitUtc == null))
                stop.ActualExitUtc ??= msg.TimestampUtc;
            var visited = ordered.Count(s => s.Status == "visited");
            var skipped = ordered.Count(s => s.Status == "skipped");
            var last = ordered[^1];
            var deviation = last.DeviationMinutes ?? 0;
            var share = ordered.Count == 0 ? 0 : (double)visited / ordered.Count;
            trip.Result = skipped == 0 ? (deviation <= -3 ? "early" : "ok")
                : share < 0.2 ? "missed" : visited == 0 ? "missed" : "part";
            trip.Status = TripStatus.Completed;
            trip.CompletedAtUtc = msg.TimestampUtc;
            if (trip.StartedAtUtc is null) trip.StartedAtUtc = msg.TimestampUtc;
        }

        await db.SaveChangesAsync();

        var lastVisitedForDeviation = ordered.OrderBy(s => s.Position).LastOrDefault(s => s.ActualEntryUtc != null);
        var deviationNow = lastVisitedForDeviation?.DeviationMinutes;
        var status = (int)trip.Status;

        await trackingHub.Clients.Group($"depot:{trip.DepotId}").SendAsync("TripUpdate", new
        {
            tripId = trip.Id, depotId = trip.DepotId, objectId = msg.ObjectId, msg.Lat, msg.Lon,
            msg.Speed, msg.Course, timestamp = msg.TimestampUtc, status, deviation = deviationNow,
            result = trip.Result, visited = ordered.Count(s => s.Status == "visited"), total = ordered.Count,
            skipped = ordered.Count(s => s.Status == "skipped")
        });

        var tokens = await db.LocatorLinks.AsNoTracking().Where(l => l.DepotId == trip.DepotId)
            .Select(l => l.Token).ToListAsync();
        foreach (var token in tokens)
        {
            await locatorHub.Clients.Group($"locator:{token}").SendAsync("VehicleUpdate", new
            {
                objectId = msg.ObjectId, msg.Lat, msg.Lon, msg.Speed, msg.Course,
                timestamp = msg.TimestampUtc, tripId = trip.Id, routeId = trip.RouteId,
                routeNumber = trip.Route?.Number
            });
        }

        // In-app notification for skipped stops (each stop once).
        if (newlySkipped.Count > 0)
        {
            foreach (var s in newlySkipped)
            {
                var title = "Пропуск остановки";
                var message = $"Рейс {trip.Route?.Number} пропустил остановку «{s.Stop?.Name}»";
                db.Notifications.Add(new Notification
                {
                    DepotId = trip.DepotId, TripId = trip.Id, Type = "skip",
                    Title = title, Message = message, CreatedAtUtc = msg.TimestampUtc
                });
            }
            await db.SaveChangesAsync();
        }

        await SendWebhooksAsync(trip, msg, ordered, events);
    }

    private void MarkSkipped(Trip trip, TripStop stop, TelemetryMessage msg, List<(int Tp, long? StopId)> events)
    {
        stop.Status = "skipped";
        stop.ActualEntryUtc = null;
        stop.ActualExitUtc = null;
        events.Add((256, stop.StopId));
        db.TripEvents.Add(new TripEvent
        {
            TripId = trip.Id, Tp = 256, StopId = stop.StopId, TimestampUtc = msg.TimestampUtc,
            ObjectId = msg.ObjectId, Message = $"Пропуск остановки «{stop.Stop?.Name}»"
        });
    }

    private async Task SendWebhooksAsync(Trip trip, TelemetryMessage msg, List<TripStop> ordered, List<(int Tp, long? StopId)> events)
    {
        if (events.Count == 0) return;
        var endpoints = await db.ServerNotifications.AsNoTracking()
            .Where(n => n.DepotId == trip.DepotId && n.IsActive).ToListAsync();
        if (endpoints.Count == 0) return;

        foreach (var (tp, stopId) in events)
        {
            var matching = endpoints.Where(e => (e.EventTypesMask & tp) != 0)
                .Select(e => (e.Url, e.Method)).ToList();
            if (matching.Count == 0) continue;
            var payload = new
            {
                tid = trip.Id,
                pos = new { x = msg.Lon, y = msg.Lat, s = msg.Speed, c = msg.Course },
                u = 0,
                rid = trip.RouteId,
                tp,
                i = stopId ?? 0,
                tm = new DateTimeOffset(DateTime.SpecifyKind(msg.TimestampUtc, DateTimeKind.Utc)).ToUnixTimeSeconds()
            };
            try { await webhooks.SendAsync(matching, payload); }
            catch (Exception ex) { log.LogWarning(ex, "Ошибка отправки webhook для рейса {TripId}", trip.Id); }
        }
        foreach (var e in endpoints) e.LastTriggeredAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
    }
}
