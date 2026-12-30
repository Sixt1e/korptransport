using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public static class LocatorEndpoints
{
    private record ArrivalCandidate(
        long TripId, string? ObjectId, string? ObjectName, DateTime PlannedUtc, DateTime EstimatedUtc,
        double? DeviationMinutes, double Minutes, string Text, bool IsSpecial, DateTime SortTime);

    public static void MapLocatorEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/locator").AllowAnonymous();
        g.MapGet("/{token}", Meta);
        g.MapGet("/{token}/stops", Stops);
        g.MapGet("/{token}/routes", Routes);
        g.MapGet("/{token}/routes/{id:long}", RouteDetails);
        g.MapGet("/{token}/stops/{id:long}", StopRoutes);
        g.MapGet("/{token}/vehicles", Vehicles);
        g.MapGet("/{token}/vehicles/{objectId}", VehicleRoute);
    }

    private static async Task<(LocatorLink? Link, List<Route> Routes, Depot? Depot)> Resolve(string token, AppDbContext db)
    {
        var link = await db.LocatorLinks.FirstOrDefaultAsync(l => l.Token == token);
        if (link is null) return (null, new List<Route>(), null);
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == link.DepotId);
        var q = db.Routes.AsNoTracking()
            .Include(r => r.Stops).ThenInclude(rs => rs.Stop)
            .Include(r => r.Schedules)
            .Where(r => r.DepotId == link.DepotId && !r.IsDeleted && r.IsEnabled && r.Schedules.Any());
        if (link.RouteGroupId is long gid)
        {
            var group = await db.RouteGroups.AsNoTracking().FirstOrDefaultAsync(g => g.Id == gid && g.DepotId == link.DepotId);
            if (group is null) return (link, new List<Route>(), depot);
            var routeIds = await db.RouteGroupRoutes.Where(x => x.RouteGroupId == gid).Select(x => x.RouteId).ToListAsync();
            q = q.Where(r => routeIds.Contains(r.Id));
        }
        var routes = await q.OrderBy(r => r.TransportType).ThenBy(r => r.Number).ToListAsync();
        return (link, routes, depot);
    }

    private static async Task<IResult> Meta(string token, AppDbContext db)
    {
        var link = await db.LocatorLinks.FirstOrDefaultAsync(l => l.Token == token);
        if (link is null) return Results.NotFound();
        link.Visits++;
        link.LastUsedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == link.DepotId);
        var group = link.RouteGroupId is long gid
            ? await db.RouteGroups.AsNoTracking().FirstOrDefaultAsync(g => g.Id == gid) : null;
        return Results.Ok(new
        {
            link.Title, link.Token, depotId = link.DepotId, depotName = depot?.Name,
            timezone = depot?.Timezone, routeGroupId = link.RouteGroupId, routeGroupName = group?.Name,
            online = true, generatedAtUtc = DateTime.UtcNow
        });
    }

    private static async Task<IResult> Stops(string token, string? search, AppDbContext db)
    {
        var (link, routes, _) = await Resolve(token, db);
        if (link is null) return Results.NotFound();
        var stops = routes.SelectMany(r => r.Stops).Select(rs => rs.Stop).Where(s => s is not null)
            .Select(s => s!).DistinctBy(s => s.Id).ToList();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            stops = stops.Where(s => s.Name.ToLower().Contains(term) || (s.Description?.ToLower().Contains(term) ?? false)).ToList();
        }
        return Results.Ok(stops.OrderBy(s => s.Name).Select(s => new
        {
            s.Id, s.Name, s.Description, s.TypesMask, s.Lat, s.Lon
        }));
    }

    private static async Task<IResult> Routes(string token, string? search, int? type, AppDbContext db)
    {
        var (link, routes, _) = await Resolve(token, db);
        if (link is null) return Results.NotFound();
        if (type is int t) routes = routes.Where(r => r.TransportType == t).ToList();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            routes = routes.Where(r => r.Number.ToLower().Contains(term) || r.Name.ToLower().Contains(term)).ToList();
        }
        return Results.Ok(routes.Select(r => new
        {
            r.Id, r.Number, r.Name, r.TransportType, r.Description,
            stopsCount = r.Stops.Count, schedulesCount = r.Schedules.Count
        }));
    }

    private static async Task<Dictionary<int, List<ArrivalCandidate>>> Arrivals(
        Route route, AppDbContext db, Depot depot, DateTime now)
    {
        var today = TimeUtil.LocalDate(depot, now);
        var trips = await db.Trips.AsNoTracking().Include(t => t.Stops)
            .Where(t => t.RouteId == route.Id && t.Date == today && t.Status != TripStatus.Cancelled && t.Status != TripStatus.Completed)
            .ToListAsync();
        var objects = await db.TelemetryObjects.AsNoTracking().ToDictionaryAsync(o => o.Id, o => o.Name);
        var result = new Dictionary<int, List<ArrivalCandidate>>();
        foreach (var trip in trips)
        {
            var ordered = trip.Stops.OrderBy(s => s.Position).ToList();
            var started = trip.StartedAtUtc is not null;
            var lastVisited = ordered.LastOrDefault(s => s.ActualEntryUtc is not null);
            var deviation = lastVisited?.DeviationMinutes;
            for (int p = 0; p < ordered.Count; p++)
            {
                var stop = ordered[p];
                if (stop.PlannedUtc is null || stop.ActualEntryUtc is not null) continue;
                var planned = stop.PlannedUtc.Value;
                var estimated = planned.AddMinutes(deviation ?? 0);
                var notDepartedLate = !started && now > planned;
                if (!notDepartedLate && estimated < now.AddMinutes(-5)) continue;
                var minutes = Math.Max(0, Math.Round((estimated - now).TotalMinutes, 0));
                var candidate = new ArrivalCandidate(
                    trip.Id, trip.ObjectId,
                    trip.ObjectId is null ? "Без объекта" : objects.GetValueOrDefault(trip.ObjectId, "Неизвестный объект"),
                    planned, estimated, deviation is double d ? Math.Round(d, 1) : null,
                    notDepartedLate ? 0 : minutes, notDepartedLate ? "< 1" : $"{minutes:0} мин",
                    notDepartedLate, notDepartedLate ? now : estimated);
                if (!result.TryGetValue(p, out var list)) result[p] = list = new List<ArrivalCandidate>();
                list.Add(candidate);
            }
        }
        foreach (var list in result.Values)
            list.Sort((a, b) => a.SortTime.CompareTo(b.SortTime));
        return result;
    }

    private static async Task<IResult> RouteDetails(string token, long id, AppDbContext db)
    {
        var (link, routes, depot) = await Resolve(token, db);
        if (link is null) return Results.NotFound();
        if (depot is null) return Results.NotFound();
        var route = routes.FirstOrDefault(r => r.Id == id);
        if (route is null) return Results.NotFound();
        var now = DateTime.UtcNow;
        var arrivals = await Arrivals(route, db, depot, now);
        var stops = route.Stops.OrderBy(rs => rs.Position).Select(rs =>
        {
            var list = arrivals.GetValueOrDefault(rs.Position) ?? new List<ArrivalCandidate>();
            return new
            {
                rs.Position, rs.StopId, Name = rs.Stop?.Name ?? "?", Description = rs.Stop?.Description,
                Lat = rs.Stop?.Lat ?? 0, Lon = rs.Stop?.Lon ?? 0,
                next = list.Count > 0 ? list[0] : null,
                following = list.Count > 1 ? list[1] : null
            };
        }).ToList();
        return Results.Ok(new
        {
            route = new { route.Id, route.Number, route.Name, route.TransportType, route.Description },
            stops,
            line = route.Stops.OrderBy(rs => rs.Position).Select(rs => new { Lat = rs.Stop?.Lat ?? 0, Lon = rs.Stop?.Lon ?? 0 }).ToList()
        });
    }

    private static async Task<IResult> StopRoutes(string token, long id, AppDbContext db)
    {
        var (link, routes, _) = await Resolve(token, db);
        if (link is null) return Results.NotFound();
        var result = routes.Where(r => r.Stops.Any(rs => rs.StopId == id)).Select(r => new
        {
            r.Id, r.Number, r.Name, r.TransportType
        }).ToList();
        return Results.Ok(result);
    }

    private static async Task<IResult> Vehicles(string token, AppDbContext db)
    {
        var (link, routes, depot) = await Resolve(token, db);
        if (link is null) return Results.NotFound();
        if (depot is null) return Results.Ok(Array.Empty<object>());
        var routeIds = routes.Select(r => r.Id).ToList();
        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        var now = DateTime.UtcNow;
        var trips = await db.Trips.AsNoTracking().Include(t => t.Route)
            .Where(t => t.DepotId == link.DepotId && t.Date == today && t.Status == TripStatus.Active &&
                        t.ObjectId != null && routeIds.Contains(t.RouteId))
            .OrderByDescending(t => t.ActivationAtUtc).ToListAsync();
        var objectIds = trips.Select(t => t.ObjectId!).Distinct().ToList();
        var objects = await db.TelemetryObjects.AsNoTracking().Where(o => objectIds.Contains(o.Id)).ToDictionaryAsync(o => o.Id);
        var result = new List<object>();
        foreach (var group in trips.GroupBy(t => t.ObjectId!))
        {
            var trip = group.First();
            objects.TryGetValue(group.Key, out var obj);
            if (obj?.LastSeenAtUtc is null || (now - obj.LastSeenAtUtc.Value).TotalMinutes > 10) continue;
            result.Add(new
            {
                objectId = group.Key, name = obj.Name, obj.LastLat, obj.LastLon, obj.LastSpeed, obj.LastSeenAtUtc,
                tripId = trip.Id, routeId = trip.RouteId, routeNumber = trip.Route?.Number, routeName = trip.Route?.Name,
                transportType = trip.Route?.TransportType ?? 1
            });
        }
        return Results.Ok(result);
    }

    private static async Task<IResult> VehicleRoute(string token, string objectId, AppDbContext db)
    {
        var (link, routes, depot) = await Resolve(token, db);
        if (link is null) return Results.NotFound();
        if (depot is null) return Results.NotFound();
        var routeIds = routes.Select(r => r.Id).ToList();
        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        var trip = await db.Trips.AsNoTracking().Include(t => t.Route).Include(t => t.Stops).ThenInclude(s => s.Stop)
            .Where(t => t.DepotId == link.DepotId && t.ObjectId == objectId && t.Date == today &&
                        routeIds.Contains(t.RouteId) && t.Status == TripStatus.Active)
            .OrderByDescending(t => t.ActivationAtUtc).FirstOrDefaultAsync();
        if (trip is null) return Results.NotFound();
        return Results.Ok(new
        {
            tripId = trip.Id,
            route = new { trip.Route?.Id, trip.Route?.Number, trip.Route?.Name, trip.Route?.TransportType },
            stops = trip.Stops.OrderBy(s => s.Position).Select(s => new
            {
                s.Position, s.StopId, Name = s.Stop?.Name ?? "?", Lat = s.Stop?.Lat ?? 0, Lon = s.Stop?.Lon ?? 0,
                s.PlannedUtc, s.ActualEntryUtc, s.Status
            }).ToList()
        });
    }
}
