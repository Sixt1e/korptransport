using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Services;

public class TripGenerationService(AppDbContext db, ILogger<TripGenerationService> log)
{
    public async Task<int> GenerateTripsAsync(long depotId, DateOnly date, bool onlyActiveSchemes = true)
    {
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(x => x.Id == depotId);
        if (depot is null) return 0;

        var routes = await db.Routes
            .Include(r => r.Stops).ThenInclude(rs => rs.Stop)
            .Include(r => r.Schedules).ThenInclude(s => s.Stops).ThenInclude(ss => ss.Stop)
            .Include(r => r.BoundObjects)
            .Where(r => r.DepotId == depotId && r.IsEnabled && !r.IsDeleted)
            .ToListAsync();

        var existing = await db.Trips
            .Where(t => t.DepotId == depotId && t.Date == date)
            .Select(t => new { t.RouteId, t.ScheduleId })
            .ToListAsync();
        var existingKeys = existing.Select(x => (x.RouteId, x.ScheduleId)).ToHashSet();

        var schemes = await db.ActionSchemes.AsNoTracking().Where(x => x.DepotId == depotId).ToListAsync();
        var objects = await db.TelemetryObjects.AsNoTracking().Where(x => x.IsActive).ToListAsync();
        var objectMap = objects.ToDictionary(x => x.Id, x => x);
        var releases = await db.Releases.Include(r => r.Schedules)
            .Where(r => r.DepotId == depotId).ToListAsync();

        int created = 0;
        int autoIndex = 0;
        var objectIntervals = new Dictionary<string, List<(DateTime Start, DateTime End)>>();

        foreach (var route in routes)
        {
            foreach (var schedule in route.Schedules.Where(s => s.Type == "time"))
            {
                if (schedule.SchemeId is long schemeId)
                {
                    var scheme = schemes.FirstOrDefault(x => x.Id == schemeId);
                    if (onlyActiveSchemes && !scheme.IsActive(date)) continue;
                    if (scheme is null) continue;
                }

                if (existingKeys.Contains((route.Id, schedule.Id))) continue;
                if (schedule.Stops.Count == 0) continue;

                var rows = BuildTripRows(schedule, route, depot, date);
                if (rows.Count == 0) continue;

                var release = releases.FirstOrDefault(r => r.Schedules.Any(x => x.ScheduleId == schedule.Id));
                string? objectId = schedule.ObjectId ?? release?.ObjectId;

                var startUtc = rows[0].PlannedUtc!.Value;
                var endUtc = rows[^1].PlannedUtc!.Value;

                if (objectId is null && route.AutoAssign)
                {
                    var pool = ExpandObjects(route, objectMap, objects);
                    if (pool.Count > 0)
                    {
                        int chosen = -1;
                        for (int i = 0; i < pool.Count; i++)
                        {
                            var candidate = pool[(autoIndex + i) % pool.Count];
                            if (!ObjectHasOverlap(candidate.Id, startUtc, endUtc, objectIntervals))
                            {
                                chosen = (autoIndex + i) % pool.Count;
                                break;
                            }
                        }
                        if (chosen < 0) chosen = autoIndex % pool.Count;
                        objectId = pool[chosen].Id;
                        autoIndex = chosen + 1;
                    }
                }

                if (objectId is not null)
                {
                    if (!objectIntervals.TryGetValue(objectId, out var intervals))
                        objectIntervals[objectId] = intervals = new List<(DateTime Start, DateTime End)>();
                    intervals.Add((startUtc, endUtc));
                }

                var trip = new Trip
                {
                    DepotId = depotId,
                    RouteId = route.Id,
                    ScheduleId = schedule.Id,
                    ReleaseId = release?.Id,
                    ObjectId = objectId,
                    Date = date,
                    PlannedStartUtc = rows[0].PlannedUtc!.Value,
                    PlannedEndUtc = rows[^1].PlannedUtc!.Value,
                    ActivationAtUtc = rows[0].PlannedUtc!.Value.AddMinutes(-depot.ActivationOffsetMinutes),
                    Status = TripStatus.Planned,
                    Stops = rows.Select(r => new TripStop
                    {
                        StopId = r.StopId,
                        Position = r.Position,
                        PlannedUtc = r.PlannedUtc,
                        Status = "pending",
                        IsFirst = r.Position == 0,
                        IsLast = r.Position == rows.Count - 1
                    }).ToList()
                };
                db.Trips.Add(trip);
                created++;
                existingKeys.Add((route.Id, schedule.Id));
            }
        }

        if (created > 0)
        {
            await db.SaveChangesAsync();
            log.LogInformation("Сгенерировано {Count} рейсов на {Date} для депо {DepotId}", created, date, depotId);
        }
        return created;
    }

    public async Task EnsureTripsAsync(long depotId, DateOnly date)
    {
        await GenerateTripsAsync(depotId, date);
    }

    private static bool ObjectHasOverlap(string objectId, DateTime start, DateTime end,
        Dictionary<string, List<(DateTime Start, DateTime End)>> intervals)
    {
        if (!intervals.TryGetValue(objectId, out var list)) return false;
        return list.Any(x => x.Start < end && start < x.End);
    }

    private static List<TelemetryObject> ExpandObjects(Route route, Dictionary<string, TelemetryObject> objectMap, List<TelemetryObject> all)
    {
        var result = new List<TelemetryObject>();
        foreach (var bound in route.BoundObjects)
        {
            if (!bound.IsGroup)
            {
                if (objectMap.TryGetValue(bound.ObjectId, out var obj)) result.Add(obj);
            }
            else
            {
                result.AddRange(all.Where(x => x.GroupId == bound.ObjectId));
            }
        }
        return result.DistinctBy(x => x.Id).ToList();
    }

    private record TripRow(long StopId, int Position, DateTime? PlannedUtc);

    private static List<TripRow> BuildTripRows(Schedule schedule, Route route, Depot depot, DateOnly date)
    {
        var rows = schedule.Stops.OrderBy(s => s.Position).ToList();
        if (rows.Count == 0) return new List<TripRow>();

        var abs = new int?[rows.Count];
        for (int i = 0; i < rows.Count; i++)
        {
            if (rows[i].TimeMinutes >= 0)
                abs[i] = rows[i].TimeMinutes + rows[i].DayOffset * 1440;
        }

        // The first and last scheduled times are required for a valid time schedule.
        if (abs[0] is null || abs[^1] is null) return new List<TripRow>();

        // Fill optional intermediate times by linear interpolation.
        int prev = 0;
        for (int i = 1; i < rows.Count; i++)
        {
            if (abs[i] is not null)
            {
                if (i - prev > 1)
                {
                    var a = abs[prev]!.Value;
                    var b = abs[i]!.Value;
                    for (int j = prev + 1; j < i; j++)
                        abs[j] = a + (int)Math.Round((b - a) * (j - prev) / (double)(i - prev));
                }
                prev = i;
            }
        }

        var result = new List<TripRow>();
        for (int i = 0; i < rows.Count; i++)
        {
            var minutes = abs[i]!.Value;
            var dayOffset = minutes / 1440;
            var timeOfDay = ((minutes % 1440) + 1440) % 1440;
            result.Add(new TripRow(rows[i].StopId, i, TimeUtil.ToUtc(depot, date, timeOfDay, dayOffset)));
        }
        return result;
    }
}
