using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record TripObjectRequest(string? ObjectId);

public static class TripEndpoints
{
    public static void MapTripEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/trips").RequireAuthorization();
        g.MapGet("", List);
        g.MapGet("/{id:long}", Get);
        g.MapPut("/{id:long}/object", SetObject);
        g.MapPost("/{id:long}/cancel", Cancel);
        g.MapPost("/{id:long}/restore", Restore);
        g.MapGet("/{id:long}/print", Print);
    }

    private static async Task<(Trip Trip, EffectivePermissions Perms)> Access(long id, AppDbContext db, RequestUser ru, PermissionService ps, bool forMutation = false)
    {
        var trip = await db.Trips
            .Include(t => t.Route)
            .Include(t => t.Stops).ThenInclude(s => s.Stop)
            .Include(t => t.Events).ThenInclude(e => e.Stop)
            .FirstOrDefaultAsync(t => t.Id == id);
        if (trip is null) throw new ApiException("Рейс не найден", 404);
        var perms = await ru.RequireDepotAsync(trip.DepotId, p => p.Trips || p.IsAdmin);
        if (!perms.IsAdmin && perms.RouteGroupId is long)
        {
            var acc = await ru.RequireAccountAsync();
            var visible = await ps.GetVisibleRouteIdsAsync(acc, trip.DepotId, perms);
            if (!visible.Contains(trip.RouteId)) throw new ApiException("Рейс недоступен в вашей группе маршрутов", 403);
        }
        if (forMutation)
        {
            var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == trip.DepotId);
            if (depot is not null)
            {
                var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
                if (trip.Date < today || trip.Date > today.AddDays(7))
                    throw new ApiException("Манипуляции с рейсами разрешены только в пределах ближайших 7 дней", 409);
            }
        }
        return (trip, perms);
    }

    public static async Task<Dictionary<string, string>> ObjectNames(AppDbContext db)
    {
        var names = await db.TelemetryObjects.ToDictionaryAsync(o => o.Id, o => o.Name);
        foreach (var g in await db.TelemetryGroups.ToListAsync()) names[g.Id] = g.Name;
        return names;
    }

    public static TripDto ToDto(Trip t, Dictionary<string, string> names, HashSet<long> overlapping)
    {
        var lastVisited = t.Stops.OrderBy(s => s.Position).LastOrDefault(s => s.ActualEntryUtc != null);
        double? deviation = null;
        if (lastVisited?.DeviationMinutes is double d) deviation = Math.Round(d, 1);
        else if (lastVisited?.ActualEntryUtc is DateTime a && lastVisited.PlannedUtc is DateTime p)
            deviation = Math.Round((a - p).TotalMinutes, 1);
        var objectName = t.ObjectId is not null && names.TryGetValue(t.ObjectId, out var n) ? n : null;
        return new TripDto(
            t.Id, t.RouteId, t.Route?.Number ?? "", t.Route?.Name ?? "", t.Route?.TransportType ?? 0,
            t.ScheduleId, t.ReleaseId, t.ObjectId, objectName, t.Date,
            t.PlannedStartUtc, t.PlannedEndUtc, t.ActivationAtUtc, (int)t.Status, t.Result, t.IsPart,
            t.StartedAtUtc, t.CompletedAtUtc, t.CancelledAtUtc,
            t.Stops.Count, t.Stops.Count(s => s.Status == "visited"), deviation,
            overlapping.Contains(t.Id), t.IsRelative);
    }

    private static async Task<IResult> List(
        long depotId, DateOnly? date, string? groupBy, string? filter, int? type, string? search,
        AppDbContext db, RequestUser ru, PermissionService ps, TripGenerationService gen)
    {
        var perms = await ru.RequireDepotAsync(depotId, p => p.Trips || p.IsAdmin);
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == depotId);
        if (depot is null) return Results.NotFound();
        var day = date ?? TimeUtil.LocalDate(depot, DateTime.UtcNow);
        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        if (day >= today) await gen.EnsureTripsAsync(depotId, day);

        var acc = await ru.RequireAccountAsync();
        var visible = await ps.GetVisibleRouteIdsAsync(acc, depotId, perms);
        var trips = await db.Trips.AsNoTracking()
            .Include(t => t.Route)
            .Include(t => t.Stops)
            .Where(t => t.DepotId == depotId && t.Date == day && (perms.IsAdmin || perms.RouteGroupId == null || visible.Contains(t.RouteId)))
            .ToListAsync();

        var names = await ObjectNames(db);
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

        var dtos = trips.Select(t => ToDto(t, names, overlapping)).ToList();
        if (type is int tt) dtos = dtos.Where(t => t.TransportType == tt).ToList();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            dtos = dtos.Where(t => t.RouteNumber.ToLower().Contains(term) || t.RouteName.ToLower().Contains(term) ||
                                    (t.ObjectName != null && t.ObjectName.ToLower().Contains(term))).ToList();
        }

        var counts = new
        {
            all = dtos.Count,
            active = dtos.Count(t => t.Status == (int)TripStatus.Active),
            overlapping = dtos.Count(t => t.Overlapping),
            noObject = dtos.Count(t => string.IsNullOrEmpty(t.ObjectId)),
            planned = dtos.Count(t => t.Status == (int)TripStatus.Planned),
            completed = dtos.Count(t => t.Status == (int)TripStatus.Completed),
            cancelled = dtos.Count(t => t.Status == (int)TripStatus.Cancelled)
        };

        if (string.Equals(filter, "active", StringComparison.OrdinalIgnoreCase)) dtos = dtos.Where(t => t.Status == (int)TripStatus.Active).ToList();
        else if (string.Equals(filter, "overlapping", StringComparison.OrdinalIgnoreCase)) dtos = dtos.Where(t => t.Overlapping).ToList();
        else if (string.Equals(filter, "noobject", StringComparison.OrdinalIgnoreCase)) dtos = dtos.Where(t => string.IsNullOrEmpty(t.ObjectId)).ToList();

        dtos = string.Equals(groupBy, "object", StringComparison.OrdinalIgnoreCase)
            ? dtos.OrderBy(t => t.ObjectName ?? "яяя").ThenBy(t => t.PlannedStartUtc).ToList()
            : string.Equals(groupBy, "release", StringComparison.OrdinalIgnoreCase)
                ? dtos.OrderBy(t => t.ReleaseId).ThenBy(t => t.PlannedStartUtc).ToList()
                : dtos.OrderBy(t => t.TransportType).ThenBy(t => t.RouteNumber).ThenBy(t => t.PlannedStartUtc).ToList();

        return Results.Ok(new { date = day, trips = dtos, counts });
    }

    private static async Task<IResult> Get(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (trip, _) = await Access(id, db, ru, ps);
        var names = await ObjectNames(db);
        var dto = ToDto(trip, names, new HashSet<long>());
        var stops = trip.Stops.OrderBy(s => s.Position).Select(s => new TripStopDto(
            s.Id, s.Position, s.StopId, s.Stop?.Name ?? "?", s.PlannedUtc, s.ActualEntryUtc, s.ActualExitUtc,
            s.DeviationMinutes is double d ? Math.Round(d, 1) : null, s.Status, s.IsFirst, s.IsLast,
            s.Stop?.Lat ?? 0, s.Stop?.Lon ?? 0)).ToList();
        var events = trip.Events.OrderBy(e => e.TimestampUtc).Select(e => new TripEventDto(
            e.Id, e.Tp, e.StopId, e.Stop?.Name, e.TimestampUtc, e.Message, e.ObjectId)).ToList();
        return Results.Ok(new TripDetailsDto(dto, stops, events));
    }

    private static async Task<IResult> SetObject(long id, [FromBody] TripObjectRequest req, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (trip, _) = await Access(id, db, ru, ps, forMutation: true);
        if (!string.IsNullOrWhiteSpace(req.ObjectId) &&
            !await db.TelemetryObjects.AnyAsync(o => o.Id == req.ObjectId) &&
            !await db.TelemetryGroups.AnyAsync(g => g.Id == req.ObjectId))
            return Results.Problem("Объект не найден", statusCode: 400);
        if (trip.Status == TripStatus.Cancelled) return Results.Problem("Нельзя назначить объект на отменённый рейс", statusCode: 409);
        var newObject = string.IsNullOrWhiteSpace(req.ObjectId) ? null : req.ObjectId;
        if (trip.ObjectId != newObject && trip.Status == TripStatus.Active && trip.Stops.Any(s => s.ActualEntryUtc != null))
            trip.IsPart = true;
        trip.ObjectId = newObject;
        await db.SaveChangesAsync();
        var names = await ObjectNames(db);
        return Results.Ok(ToDto(trip, names, new HashSet<long>()));
    }

    private static async Task<IResult> Cancel(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (trip, _) = await Access(id, db, ru, ps, forMutation: true);
        if (trip.Status == TripStatus.Completed) return Results.Problem("Рейс уже выполнен", statusCode: 409);
        trip.Status = TripStatus.Cancelled;
        trip.CancelledAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var names = await ObjectNames(db);
        return Results.Ok(ToDto(trip, names, new HashSet<long>()));
    }

    private static async Task<IResult> Restore(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (trip, _) = await Access(id, db, ru, ps, forMutation: true);
        if (trip.Status != TripStatus.Cancelled) return Results.Problem("Рейс не отменён", statusCode: 409);
        trip.Status = DateTime.UtcNow >= trip.ActivationAtUtc ? TripStatus.Active : TripStatus.Planned;
        trip.CancelledAtUtc = null;
        await db.SaveChangesAsync();
        var names = await ObjectNames(db);
        return Results.Ok(ToDto(trip, names, new HashSet<long>()));
    }

    private static async Task<IResult> Print(long id, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (trip, _) = await Access(id, db, ru, ps);
        var names = await ObjectNames(db);
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == trip.DepotId);
        var stops = trip.Stops.OrderBy(s => s.Position).Select(s => new
        {
            s.Position, Stop = s.Stop?.Name ?? "?", s.PlannedUtc, s.ActualEntryUtc,
            Deviation = s.DeviationMinutes is double d ? Math.Round(d, 1) : (double?)null, s.Status
        }).ToList();
        return Results.Ok(new
        {
            depot = new { depot?.Name, depot?.CompanyName, depot?.Phone, depot?.Email, depot?.Timezone },
            trip = ToDto(trip, names, new HashSet<long>()),
            stops
        });
    }
}
