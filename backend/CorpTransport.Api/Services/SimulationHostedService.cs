using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Services;

/// <summary>
/// A deterministic GlonassSoft simulator. It produces telemetry messages for assigned trips
/// and feeds them through the same tracking pipeline that a real provider would use.
/// </summary>
public class SimulationHostedService(IServiceProvider services, IConfiguration configuration, ILogger<SimulationHostedService> log)
    : BackgroundService
{
    private DateTime _lastCleanup = DateTime.MinValue;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!configuration.GetValue<bool>("Simulation:Enabled", true))
        {
            log.LogInformation("Симулятор телематики отключён настройкой Simulation:Enabled");
            return;
        }

        var seconds = Math.Max(1, configuration.GetValue<int>("Simulation:TickSeconds", 2));
        var tick = TimeSpan.FromSeconds(seconds);
        log.LogInformation("Симулятор GlonassSoft запущен, тик {Seconds} с", seconds);
        try { await Task.Delay(2000, stoppingToken); } catch (OperationCanceledException) { return; }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await TickAsync(stoppingToken);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex)
            {
                log.LogError(ex, "Ошибка тика симулятора телематики");
            }

            try { await Task.Delay(tick, stoppingToken); }
            catch (OperationCanceledException) { break; }
        }
    }

    private async Task TickAsync(CancellationToken ct)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var gen = scope.ServiceProvider.GetRequiredService<TripGenerationService>();
        var engine = scope.ServiceProvider.GetRequiredService<TripTrackingService>();
        var now = DateTime.UtcNow;

        var depots = await db.Depots.AsNoTracking().ToListAsync(ct);
        var todayByDepot = new Dictionary<long, DateOnly>();
        foreach (var depot in depots)
        {
            var today = TimeUtil.LocalDate(depot, now);
            todayByDepot[depot.Id] = today;
            await gen.EnsureTripsAsync(depot.Id, today);
        }

        var planned = await db.Trips.Where(t =>
            t.Status == TripStatus.Planned && t.ActivationAtUtc <= now).ToListAsync(ct);
        foreach (var trip in planned)
        {
            if (todayByDepot.TryGetValue(trip.DepotId, out var today) && trip.Date == today)
                trip.Status = TripStatus.Active;
        }

        // Unassigned or unobserved trips are eventually closed to keep the “active” counters sane.
        var overdue = await db.Trips.Include(t => t.Stops).Where(t =>
            t.Status == TripStatus.Active && t.PlannedEndUtc.AddMinutes(60) < now).ToListAsync(ct);
        foreach (var trip in overdue)
        {
            var visited = trip.Stops.Count(s => s.Status == "visited");
            trip.Status = TripStatus.Completed;
            trip.CompletedAtUtc = now;
            trip.Result = visited == 0 ? "missed" : visited < trip.Stops.Count ? "part" : "ok";
        }
        await db.SaveChangesAsync(ct);

        var active = await db.Trips
            .Include(t => t.Stops).ThenInclude(s => s.Stop)
            .Where(t => t.Status == TripStatus.Active && t.ObjectId != null)
            .ToListAsync(ct);

        foreach (var trip in active)
        {
            if (trip.Stops.Count == 0 || trip.Stops.Any(s => s.Stop is null)) continue;
            var delay = DelayMinutes(trip.ObjectId!);
            var effective = now.AddMinutes(-delay);
            await engine.CatchUpAsync(trip.Id, effective, delay);

            // Re-read the trip because CatchUp may have marked stops and changed the status.
            await db.Entry(trip).ReloadAsync(ct);
            var stops = await db.TripStops.Include(s => s.Stop).Where(s => s.TripId == trip.Id)
                .OrderBy(s => s.Position).ToListAsync(ct);
            if (stops.Count == 0) continue;

            var first = stops[0];
            var second = stops.Count > 1 ? stops[1] : null;
            double approachBearing = second?.Stop is not null && first.Stop is not null
                ? (GeoTools.Bearing(first.Stop.Lat, first.Stop.Lon, second.Stop.Lat, second.Stop.Lon) + 180) % 360
                : 0;
            var offset = GeoTools.Destination(first.Stop!.Lat, first.Stop.Lon, approachBearing, 450);
            var start = first.PlannedUtc ?? trip.PlannedStartUtc;
            var activation = trip.ActivationAtUtc;

            double lat, lon, course = 0, speed = 0;
            if (effective <= activation)
            {
                (lat, lon) = (offset.Lat, offset.Lon);
                course = (approachBearing + 180) % 360;
                speed = 0;
            }
            else if (effective < start)
            {
                var fraction = (effective - activation).TotalSeconds / Math.Max(1, (start - activation).TotalSeconds);
                var (al, ao) = GeoTools.Interpolate(offset.Lat, offset.Lon, first.Stop!.Lat, first.Stop.Lon, fraction);
                lat = al; lon = ao;
                course = approachBearing;
                speed = 18;
            }
            else
            {
                var last = stops[^1];
                if (last.PlannedUtc is DateTime lastPlanned && effective >= lastPlanned)
                {
                    (lat, lon) = (last.Stop!.Lat, last.Stop.Lon);
                    speed = 0;
                    course = 0;
                }
                else
                {
                    int i = 0;
                    while (i < stops.Count - 2 && stops[i + 1].PlannedUtc is DateTime next && next <= effective) i++;
                    var a = stops[i];
                    var b = stops[Math.Min(i + 1, stops.Count - 1)];
                    if (a.PlannedUtc is null || b.PlannedUtc is null || a.Stop is null || b.Stop is null) continue;
                    var span = (b.PlannedUtc.Value - a.PlannedUtc.Value).TotalSeconds;
                    var fraction = span <= 0 ? 1 : (effective - a.PlannedUtc.Value).TotalSeconds / span;
                    var (pl, po) = GeoTools.Interpolate(a.Stop.Lat, a.Stop.Lon, b.Stop.Lat, b.Stop.Lon, fraction);
                    lat = pl; lon = po;
                    course = GeoTools.Bearing(a.Stop.Lat, a.Stop.Lon, b.Stop.Lat, b.Stop.Lon);
                    speed = 19;
                }
            }

            var msg = new TelemetryMessage
            {
                ObjectId = trip.ObjectId!, TimestampUtc = now, Lat = lat, Lon = lon,
                Speed = speed, Course = course, TripId = trip.Id
            };
            db.TelemetryMessages.Add(msg);
            await engine.ProcessMessageAsync(msg);
            await db.SaveChangesAsync(ct);
        }

        if ((now - _lastCleanup).TotalMinutes > 30)
        {
            _lastCleanup = now;
            var cutoff = now.AddDays(-3);
            await db.TelemetryMessages.Where(m => m.TimestampUtc < cutoff)
                .ExecuteDeleteAsync(ct);
        }
    }

    private static double DelayMinutes(string objectId) => objectId switch
    {
        "obj-01" => 1.5,
        "obj-02" => -1.5,
        "obj-03" => 2.5,
        "obj-04" => 0.5,
        "obj-05" => 18,
        "obj-06" => -2.5,
        _ => 0
    };
}
