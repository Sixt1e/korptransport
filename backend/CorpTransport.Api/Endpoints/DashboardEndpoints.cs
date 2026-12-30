using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public static class DashboardEndpoints
{
    public static void MapDashboardEndpoints(this WebApplication app)
    {
        app.MapGet("/api/v1/dashboard", Dashboard).RequireAuthorization();
    }

    private static async Task<IResult> Dashboard(long depotId, AppDbContext db, RequestUser ru, PermissionService ps, TripGenerationService gen)
    {
        var perms = await ru.RequireDepotAsync(depotId);
        var account = await ru.RequireAccountAsync();
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == depotId);
        if (depot is null) return Results.NotFound();
        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        await gen.EnsureTripsAsync(depotId, today);
        var settings = await db.UserSettings.AsNoTracking().FirstOrDefaultAsync(x => x.AccountId == account.Id);
        var threshold = settings?.DeviationMinutes ?? 5;

        var stops = await db.Stops.AsNoTracking().Where(s => s.DepotId == depotId && !s.IsDeleted).ToListAsync();
        var stopsCounts = new
        {
            total = stops.Count,
            bus = stops.Count(s => (s.TypesMask & 1) != 0),
            trolleybus = stops.Count(s => (s.TypesMask & 2) != 0),
            tram = stops.Count(s => (s.TypesMask & 4) != 0),
            minibus = stops.Count(s => (s.TypesMask & 8) != 0),
            none = stops.Count(s => s.TypesMask == 0)
        };

        var visible = await ps.GetVisibleRouteIdsAsync(account, depotId, perms);
        var routes = await db.Routes.AsNoTracking().Include(r => r.Schedules)
            .Where(r => r.DepotId == depotId && !r.IsDeleted &&
                        (perms.IsAdmin || perms.RouteGroupId == null || visible.Contains(r.Id)))
            .ToListAsync();
        var routesCounts = new
        {
            total = routes.Count,
            bus = routes.Count(r => r.TransportType == 1),
            trolleybus = routes.Count(r => r.TransportType == 2),
            tram = routes.Count(r => r.TransportType == 3),
            minibus = routes.Count(r => r.TransportType == 4),
            disabled = routes.Count(r => !r.IsEnabled),
            schedulesTotal = routes.Sum(r => r.Schedules.Count),
            withoutSchedules = routes.Count(r => r.Schedules.Count == 0)
        };

        var trips = await db.Trips.AsNoTracking().Include(t => t.Stops).Include(t => t.Route)
            .Where(t => t.DepotId == depotId && t.Date == today &&
                        (perms.IsAdmin || perms.RouteGroupId == null || visible.Contains(t.RouteId)))
            .ToListAsync();
        var overlapping = new HashSet<long>();
        foreach (var group in trips.Where(t => t.ObjectId != null && t.Status != TripStatus.Cancelled).GroupBy(t => t.ObjectId))
        {
            var arr = group.OrderBy(t => t.PlannedStartUtc).ToList();
            for (int i = 0; i < arr.Count; i++)
                for (int j = i + 1; j < arr.Count; j++)
                    if (arr[i].PlannedStartUtc < arr[j].PlannedEndUtc && arr[j].PlannedStartUtc < arr[i].PlannedEndUtc)
                    {
                        overlapping.Add(arr[i].Id);
                        overlapping.Add(arr[j].Id);
                    }
        }
        var tripsCounts = new
        {
            remainingToday = trips.Count(t => t.Status is TripStatus.Planned or TripStatus.Active),
            activeNow = trips.Count(t => t.Status == TripStatus.Active),
            overlapping = trips.Count(t => overlapping.Contains(t.Id)),
            noObject = trips.Count(t => t.ObjectId == null && t.Status != TripStatus.Cancelled)
        };

        var now = DateTime.UtcNow;
        var active = trips.Where(t => t.Status == TripStatus.Active).ToList();
        int late = 0, ahead = 0, noShow = 0, noObject = 0, ok = 0;
        foreach (var trip in active)
        {
            var visited = trip.Stops.Count(s => s.ActualEntryUtc != null);
            if (string.IsNullOrEmpty(trip.ObjectId)) { noObject++; continue; }
            if (visited == 0 && now > trip.PlannedStartUtc.AddMinutes(3)) { noShow++; continue; }
            var last = trip.Stops.OrderBy(s => s.Position).LastOrDefault(s => s.DeviationMinutes != null);
            var d = last?.DeviationMinutes ?? 0;
            if (d > threshold) late++;
            else if (d < -threshold) ahead++;
            else ok++;
        }
        var trackingCounts = new { all = active.Count, late, ahead, noShow, noObject, ok };

        return Results.Ok(new
        {
            depotId, date = today, generatedAtUtc = now,
            permissions = new
            {
                hasStops = true, hasRoutes = perms.CanAccessRoutes, hasTrips = perms.Trips || perms.IsAdmin,
                hasTracking = perms.Tracking || perms.IsAdmin, isAdmin = perms.IsAdmin
            },
            stops = stopsCounts,
            routes = routesCounts,
            trips = tripsCounts,
            tracking = trackingCounts
        });
    }
}
