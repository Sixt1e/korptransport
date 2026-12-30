using System.Globalization;
using System.Text;
using ClosedXML.Excel;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public static class ReportEndpoints
{
    public static void MapReportEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/reports").RequireAuthorization();
        g.MapGet("/base", Base);
        g.MapGet("/detailed", Detailed);
        g.MapGet("/complex-route", ComplexRoute);
        g.MapGet("/route-group", RouteGroup);
        g.MapGet("/object-group", ObjectGroup);
        g.MapGet("/trip/{id:long}/map", TripMap);
        g.MapGet("/export", Export);
    }

    private static (DateOnly From, DateOnly To) Range(long depotId, DateOnly? from, DateOnly? to, AppDbContext db)
    {
        var depot = db.Depots.AsNoTracking().FirstOrDefault(d => d.Id == depotId);
        var today = depot is null ? DateOnly.FromDateTime(DateTime.UtcNow) : TimeUtil.LocalDate(depot, DateTime.UtcNow);
        return (from ?? today.AddDays(-6), to ?? today);
    }

    private static async Task<List<Trip>> LoadTrips(
        AppDbContext db, RequestUser ru, PermissionService ps, long depotId, DateOnly from, DateOnly to,
        long[]? routeIds, string[]? objectIds, long[]? routeGroupIds = null)
    {
        var perms = await ru.RequireDepotAsync(depotId, p => p.Tracking || p.IsAdmin);
        var account = await ru.RequireAccountAsync();
        var visible = await ps.GetVisibleRouteIdsAsync(account, depotId, perms);
        var q = db.Trips.AsNoTracking()
            .Include(t => t.Route)
            .Include(t => t.Stops).ThenInclude(s => s.Stop)
            .Where(t => t.DepotId == depotId && t.Date >= from && t.Date <= to);
        if (!perms.IsAdmin && perms.RouteGroupId is not null) q = q.Where(t => visible.Contains(t.RouteId));
        if (routeIds is { Length: > 0 }) q = q.Where(t => routeIds.Contains(t.RouteId));
        if (routeGroupIds is { Length: > 0 })
        {
            var groupRouteIds = await db.RouteGroupRoutes.Where(x => routeGroupIds.Contains(x.RouteGroupId))
                .Select(x => x.RouteId).ToListAsync();
            q = q.Where(t => groupRouteIds.Contains(t.RouteId));
        }
        if (objectIds is { Length: > 0 }) q = q.Where(t => t.ObjectId != null && objectIds.Contains(t.ObjectId));
        return await q.OrderBy(t => t.Date).ThenBy(t => t.PlannedStartUtc).ToListAsync();
    }

    private static double? Deviation(Trip t)
    {
        var last = t.Stops.OrderBy(s => s.Position).LastOrDefault(s => s.DeviationMinutes != null);
        return last?.DeviationMinutes is double d ? Math.Round(d, 1) : null;
    }

    private static ReportTotalsDto Totals(List<Trip> trips)
    {
        var deviations = trips.Select(Deviation).Where(x => x != null).Select(x => x!.Value).ToList();
        var completed = trips.Count(t => t.Status == TripStatus.Completed);
        return new ReportTotalsDto(
            trips.Count,
            completed,
            trips.Count(t => t.Result == "ok"), trips.Count(t => t.Result == "part"),
            trips.Count(t => t.Result == "missed"), trips.Count(t => t.Result == "early"),
            trips.Count(t => t.Status == TripStatus.Cancelled), trips.Count(t => t.Status == TripStatus.Active),
            trips.Count(t => t.Status == TripStatus.Planned),
            deviations.Count == 0 ? null : Math.Round(deviations.Average(), 1),
            trips.Count == 0 ? 0 : Math.Round(completed * 100.0 / trips.Count, 1));
    }

    private static List<ReportRowDto> ByRoute(List<Trip> trips)
        => trips.GroupBy(t => new { t.RouteId, Number = t.Route?.Number ?? "", Name = t.Route?.Name ?? "" })
            .OrderBy(g => g.Key.Number)
            .Select(g => Row(g.Key.RouteId.ToString(), $"{g.Key.Number} — {g.Key.Name}", g.ToList())).ToList();

    private static List<ReportRowDto> ByObject(List<Trip> trips, Dictionary<string, string> names)
        => trips.GroupBy(t => t.ObjectId)
            .OrderBy(g => g.Key is null ? "я" : names.GetValueOrDefault(g.Key, g.Key))
            .Select(g => Row(g.Key ?? "none", g.Key is null ? "Без объекта" : names.GetValueOrDefault(g.Key, g.Key), g.ToList())).ToList();

    private static ReportRowDto Row(string key, string label, List<Trip> trips)
    {
        var deviations = trips.Select(Deviation).Where(x => x != null).Select(x => x!.Value).ToList();
        return new ReportRowDto(
            key, label, trips.Count,
            trips.Count(t => t.Status == TripStatus.Completed),
            trips.Count(t => t.Result == "ok"), trips.Count(t => t.Result == "part"),
            trips.Count(t => t.Result == "missed"), trips.Count(t => t.Result == "early"),
            trips.Count(t => t.Status == TripStatus.Cancelled), trips.Count(t => t.Status == TripStatus.Active),
            trips.Count(t => t.Status == TripStatus.Planned),
            deviations.Count == 0 ? null : Math.Round(deviations.Average(), 1));
    }

    private static async Task<IResult> BuildBase(
        AppDbContext db, RequestUser ru, PermissionService ps, long depotId, DateOnly from, DateOnly to,
        long[]? routeIds, string[]? objectIds, long[]? routeGroupIds = null, string? search = null)
    {
        var trips = await LoadTrips(db, ru, ps, depotId, from, to, routeIds, objectIds, routeGroupIds);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            trips = trips.Where(t => (t.Route?.Number.ToLower().Contains(term) ?? false) ||
                                     (t.Route?.Name.ToLower().Contains(term) ?? false)).ToList();
        }
        var names = await TripEndpoints.ObjectNames(db);
        var byDate = trips.GroupBy(t => t.Date).OrderBy(g => g.Key)
            .Select(g => Row(g.Key.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), g.Key.ToString("dd.MM.yyyy"), g.ToList())).ToList();
        return Results.Ok(new
        {
            from, to,
            totals = Totals(trips),
            byRoute = ByRoute(trips),
            byObject = ByObject(trips, names),
            byDate,
            tripCount = trips.Count
        });
    }

    private static async Task<IResult> Base(long depotId, DateOnly? from, DateOnly? to, long[]? routeIds, string[]? objectIds,
        string? search, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (f, t) = Range(depotId, from, to, db);
        if (f > t) return Results.Problem("Дата начала больше даты окончания", statusCode: 400);
        return await BuildBase(db, ru, ps, depotId, f, t, routeIds, objectIds, null, search);
    }

    private static async Task<IResult> Detailed(long depotId, DateOnly? from, DateOnly? to, long[]? routeIds, string[]? objectIds,
        string? search, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (f, t) = Range(depotId, from, to, db);
        if (f > t) return Results.Problem("Дата начала больше даты окончания", statusCode: 400);
        var trips = await LoadTrips(db, ru, ps, depotId, f, t, routeIds, objectIds);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            trips = trips.Where(trip => (trip.Route?.Number.ToLower().Contains(term) ?? false) ||
                                         (trip.Route?.Name.ToLower().Contains(term) ?? false)).ToList();
        }
        var names = await TripEndpoints.ObjectNames(db);
        var items = trips.Take(5000).Select(trip => new
        {
            trip = TripEndpoints.ToDto(trip, names, new HashSet<long>()),
            stops = trip.Stops.OrderBy(s => s.Position).Select(s => new
            {
                s.Position, s.StopId, Stop = s.Stop?.Name ?? "?", s.PlannedUtc, s.ActualEntryUtc, s.ActualExitUtc,
                Deviation = s.DeviationMinutes is double d ? Math.Round(d, 1) : (double?)null,
                s.Status, s.IsFirst, s.IsLast
            }).ToList()
        }).ToList();
        return Results.Ok(new { from = f, to = t, total = trips.Count, items });
    }

    private static async Task<IResult> ComplexRoute(long depotId, string number, int type, DateOnly? from, DateOnly? to,
        AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (f, t) = Range(depotId, from, to, db);
        var routeIds = await db.Routes.Where(r => r.DepotId == depotId && r.Number == number && r.TransportType == type)
            .Select(r => r.Id).ToArrayAsync();
        if (routeIds.Length == 0) return Results.NotFound();
        return await BuildBase(db, ru, ps, depotId, f, t, routeIds, null);
    }

    private static async Task<IResult> RouteGroup(long depotId, long groupId, DateOnly? from, DateOnly? to,
        AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (f, t) = Range(depotId, from, to, db);
        var exists = await db.RouteGroups.AnyAsync(g => g.Id == groupId && g.DepotId == depotId);
        if (!exists) return Results.NotFound();
        return await BuildBase(db, ru, ps, depotId, f, t, null, null, new[] { groupId });
    }

    private static async Task<IResult> ObjectGroup(long depotId, string[] groupIds, DateOnly? from, DateOnly? to,
        AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (f, t) = Range(depotId, from, to, db);
        var objectIds = await db.TelemetryObjects.Where(o => o.GroupId != null && groupIds.Contains(o.GroupId))
            .Select(o => o.Id).ToArrayAsync();
        if (objectIds.Length == 0) return Results.Ok(new { from = f, to = t, totals = Totals(new List<Trip>()), byRoute = new List<ReportRowDto>(), byObject = new List<ReportRowDto>(), byDate = new List<ReportRowDto>(), tripCount = 0 });
        return await BuildBase(db, ru, ps, depotId, f, t, null, objectIds);
    }

    private static async Task<IResult> TripMap(long id, AppDbContext db, RequestUser ru)
    {
        var trip = await db.Trips.AsNoTracking()
            .Include(t => t.Route)
            .Include(t => t.Stops).ThenInclude(s => s.Stop)
            .Include(t => t.Events).ThenInclude(e => e.Stop)
            .FirstOrDefaultAsync(t => t.Id == id);
        if (trip is null) return Results.NotFound();
        await ru.RequireDepotAsync(trip.DepotId, p => p.Tracking || p.IsAdmin);
        var names = await TripEndpoints.ObjectNames(db);
        var stops = trip.Stops.OrderBy(s => s.Position).Select(s => new
        {
            s.Position, s.StopId, Name = s.Stop?.Name ?? "?", s.PlannedUtc, s.ActualEntryUtc, s.ActualExitUtc,
            Deviation = s.DeviationMinutes is double d ? Math.Round(d, 1) : (double?)null,
            s.Status, s.IsFirst, s.IsLast, Lat = s.Stop?.Lat ?? 0, Lon = s.Stop?.Lon ?? 0
        }).ToList();
        var track = await db.TelemetryMessages.AsNoTracking().Where(m => m.TripId == id)
            .OrderBy(m => m.TimestampUtc)
            .Select(m => new { m.TimestampUtc, m.Lat, m.Lon, m.Speed, m.Course }).ToListAsync();
        var events = trip.Events.OrderBy(e => e.TimestampUtc).Select(e => new
        {
            e.Id, e.Tp, e.TimestampUtc, Stop = e.Stop?.Name, e.Message
        }).ToList();
        var line = trip.Stops.OrderBy(s => s.Position)
            .Where(s => s.Stop is not null).Select(s => new { s.Stop!.Lat, s.Stop.Lon }).ToList();
        return Results.Ok(new
        {
            trip = TripEndpoints.ToDto(trip, names, new HashSet<long>()),
            routeNumber = trip.Route?.Number, routeName = trip.Route?.Name,
            stops, track, events, line
        });
    }

    private static async Task<IResult> Export(long depotId, DateOnly? from, DateOnly? to, long[]? routeIds, string[]? objectIds,
        string? format, AppDbContext db, RequestUser ru, PermissionService ps)
    {
        var (f, t) = Range(depotId, from, to, db);
        var trips = await LoadTrips(db, ru, ps, depotId, f, t, routeIds, objectIds);
        var names = await TripEndpoints.ObjectNames(db);
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(d => d.Id == depotId);
        var timezone = depot?.Timezone;

        var header = new[] { "Дата", "Маршрут", "Название", "Объект", "План. начало", "План. окончание", "Статус", "Результат", "Остановок", "Посещено", "Отклонение, мин" };
        var rows = trips.Select(trip => new[]
        {
            trip.Date.ToString("dd.MM.yyyy", CultureInfo.InvariantCulture),
            trip.Route?.Number ?? "",
            trip.Route?.Name ?? "",
            trip.ObjectId is null ? "Без объекта" : names.GetValueOrDefault(trip.ObjectId, trip.ObjectId),
            TimeUtil.Format(trip.PlannedStartUtc, timezone, "dd.MM.yyyy HH:mm"),
            TimeUtil.Format(trip.PlannedEndUtc, timezone, "dd.MM.yyyy HH:mm"),
            StatusName(trip.Status),
            trip.Result ?? "",
            trip.Stops.Count.ToString(CultureInfo.InvariantCulture),
            trip.Stops.Count(s => s.Status == "visited").ToString(CultureInfo.InvariantCulture),
            Deviation(trip)?.ToString("0.0", CultureInfo.InvariantCulture) ?? ""
        }).ToList();

        if (string.Equals(format, "xlsx", StringComparison.OrdinalIgnoreCase))
        {
            using var wb = new XLWorkbook();
            var ws = wb.AddWorksheet("Отчёт");
            for (int c = 0; c < header.Length; c++) ws.Cell(1, c + 1).Value = header[c];
            for (int r = 0; r < rows.Count; r++)
                for (int c = 0; c < header.Length; c++)
                    ws.Cell(r + 2, c + 1).Value = rows[r][c];
            ws.SheetView.FreezeRows(1);
            var range = ws.Range(1, 1, 1, header.Length);
            range.Style.Font.Bold = true;
            ws.Columns().AdjustToContents();
            // Keep the column widths reasonable.
            foreach (var column in ws.Columns()) if (column.Width > 50) column.Width = 50;
            using var ms = new MemoryStream();
            wb.SaveAs(ms);
            return Results.File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                $"report-{f:yyyyMMdd}-{t:yyyyMMdd}.xlsx");
        }

        var sb = new StringBuilder();
        sb.AppendLine(string.Join(";", header));
        foreach (var row in rows)
            sb.AppendLine(string.Join(";", row.Select(v => v.Contains(';') || v.Contains('"') ? $"\"{v.Replace("\"", "\"\"")}\"" : v)));
        var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
        return Results.File(bytes, "text/csv", $"report-{f:yyyyMMdd}-{t:yyyyMMdd}.csv");
    }

    private static string StatusName(TripStatus s) => s switch
    {
        TripStatus.Planned => "Запланирован",
        TripStatus.Active => "Активен",
        TripStatus.Completed => "Выполнен",
        TripStatus.Cancelled => "Отменён",
        _ => s.ToString()
    };
}
