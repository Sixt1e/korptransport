using System.Text.Json;
using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record UpdateDepotSettingsRequest(
    string? Timezone, string? DstMode, bool? Online20Enabled, string? ActivationType,
    int? ActivationOffsetMinutes, string? CompanyName, string? CompanyUrl, string? Phone, string? Email);

public record PermissionUpdateRequest(
    bool DepotAdmin, bool Schemes, bool StopsCreate, bool StopsEdit, bool StopsDelete,
    bool RoutesView, bool RoutesEdit, bool ObjectsBind, bool Trips, bool Tracking, long? RouteGroupId);

public record RouteGroupRequest(string Name, long[] RouteIds);
public record LocatorLinkRequest(string Title, long? RouteGroupId);
public record ServerNotificationRequest(string Name, string Url, string Method, int[]? EventTypes, int? EventTypesMask, bool? IsActive);
public record SchemeRequest(string Name, int? InactiveDaysMask, string? SeasonStart, string? SeasonEnd, string[]? ExcludedDates);

public static class DepotEndpoints
{
    public static void MapDepotEndpoints(this WebApplication app)
    {
        var d = app.MapGroup("/api/v1/depots").RequireAuthorization();
        d.MapGet("", GetDepots);
        d.MapGet("/{id:long}", GetDepot);
        d.MapPut("/{id:long}/settings", UpdateSettings);
        d.MapGet("/{id:long}/permissions", GetPermissions);
        d.MapPut("/{id:long}/permissions/{accountId:long}", UpdatePermission);
        d.MapGet("/{id:long}/route-groups", GetRouteGroups);
        d.MapPost("/{id:long}/route-groups", CreateRouteGroup);
        d.MapPut("/{id:long}/route-groups/{gid:long}", UpdateRouteGroup);
        d.MapDelete("/{id:long}/route-groups/{gid:long}", DeleteRouteGroup);
        d.MapGet("/{id:long}/locator-links", GetLocatorLinks);
        d.MapPost("/{id:long}/locator-links", CreateLocatorLink);
        d.MapGet("/{id:long}/server-notifications", GetServerNotifications);
        d.MapPost("/{id:long}/server-notifications", CreateServerNotification);

        var links = app.MapGroup("/api/v1/locator-links").RequireAuthorization();
        links.MapPut("/{id:long}", UpdateLocatorLink);
        links.MapDelete("/{id:long}", DeleteLocatorLink);

        var sn = app.MapGroup("/api/v1/server-notifications").RequireAuthorization();
        sn.MapPut("/{id:long}", UpdateServerNotification);
        sn.MapDelete("/{id:long}", DeleteServerNotification);

        var schemes = app.MapGroup("/api/v1/action-schemes").RequireAuthorization();
        schemes.MapGet("", GetSchemes);
        schemes.MapPost("", CreateScheme);
        schemes.MapPut("/{id:long}", UpdateScheme);
        schemes.MapDelete("/{id:long}", DeleteScheme);
    }

    private static async Task<IResult> GetDepots(RequestUser ru, AppDbContext db)
    {
        var account = await ru.RequireAccountAsync();
        var me = await ru.BuildMeAsync(account);
        return Results.Ok(me.Depots);
    }

    private static async Task<IResult> GetDepot(long id, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id);
        var depot = await db.Depots.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        if (depot is null) return Results.NotFound();
        var active = await db.Accounts.Where(a => a.DepotId == id).OrderBy(a => a.Id).Select(a => a.IsDepotActive).FirstOrDefaultAsync();
        return Results.Ok(new
        {
            depot.Id, depot.Name, depot.Timezone, depot.DstMode, depot.Online20Enabled,
            depot.ActivationType, depot.ActivationOffsetMinutes, depot.LastModeChangeAtUtc,
            depot.CompanyName, depot.CompanyUrl, depot.Phone, depot.Email, depot.CreatedAtUtc,
            isDepotActive = active
        });
    }

    private static async Task<IResult> UpdateSettings(long id, [FromBody] UpdateDepotSettingsRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var depot = await db.Depots.FirstOrDefaultAsync(x => x.Id == id);
        if (depot is null) return Results.NotFound();

        var modeChanged = (req.ActivationType is not null && req.ActivationType != depot.ActivationType) ||
                          (req.ActivationOffsetMinutes is int off && off != depot.ActivationOffsetMinutes);
        if (modeChanged && depot.LastModeChangeAtUtc is DateTime last && (DateTime.UtcNow - last).TotalSeconds < 30)
            return Results.Problem("Режим активации нельзя менять чаще одного раза в 30 секунд", statusCode: 409);

        if (req.ActivationType is not null)
        {
            if (req.ActivationType is not ("schedule" or "stop"))
                return Results.Problem("Неизвестный тип активации", statusCode: 400);
            if (req.ActivationType == "stop" && !(req.Online20Enabled ?? depot.Online20Enabled))
                return Results.Problem("Активация по посещению остановки доступна только с Online 2.0", statusCode: 400);
            depot.ActivationType = req.ActivationType;
        }
        if (req.ActivationOffsetMinutes is int o)
        {
            var min = depot.ActivationType == "stop" ? 1 : 5;
            var max = depot.ActivationType == "stop" ? 60 : 10;
            if (o < min || o > max) return Results.Problem($"Смещение активации должно быть от {min} до {max} минут", statusCode: 400);
            depot.ActivationOffsetMinutes = o;
        }
        if (!string.IsNullOrWhiteSpace(req.Timezone)) depot.Timezone = req.Timezone!;
        if (!string.IsNullOrWhiteSpace(req.DstMode)) depot.DstMode = req.DstMode!;
        if (req.Online20Enabled is bool online) depot.Online20Enabled = online;
        if (req.CompanyName is not null) depot.CompanyName = req.CompanyName;
        if (req.CompanyUrl is not null) depot.CompanyUrl = req.CompanyUrl;
        if (req.Phone is not null) depot.Phone = req.Phone;
        if (req.Email is not null) depot.Email = req.Email;
        if (modeChanged) depot.LastModeChangeAtUtc = DateTime.UtcNow;

        await db.SaveChangesAsync();
        return Results.Ok(new { depot.Id, depot.ActivationType, depot.ActivationOffsetMinutes, depot.Online20Enabled, depot.LastModeChangeAtUtc });
    }

    private static async Task<IResult> GetPermissions(long id, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var accounts = await db.Accounts.AsNoTracking().Where(a => a.DepotId == id).OrderBy(a => a.Name).ToListAsync();
        var perms = await db.DepotPermissions.AsNoTracking().Where(p => p.DepotId == id).ToListAsync();
        var groups = await db.RouteGroups.AsNoTracking().Where(g => g.DepotId == id).ToDictionaryAsync(g => g.Id, g => g.Name);
        var result = accounts.Select(a =>
        {
            var p = perms.FirstOrDefault(x => x.AccountId == a.Id);
            return new PermissionDto(
                p?.Id ?? 0, id, a.Id, a.Name, a.Login, a.Role,
                p?.DepotAdmin ?? false, p?.Schemes ?? false, p?.StopsCreate ?? false, p?.StopsEdit ?? false, p?.StopsDelete ?? false,
                p?.RoutesView ?? false, p?.RoutesEdit ?? false, p?.ObjectsBind ?? false, p?.Trips ?? false, p?.Tracking ?? false,
                p?.RouteGroupId, p?.RouteGroupId is long gid && groups.TryGetValue(gid, out var gn) ? gn : null);
        }).ToList();
        return Results.Ok(result);
    }

    private static async Task<IResult> UpdatePermission(long id, long accountId, [FromBody] PermissionUpdateRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var account = await db.Accounts.FirstOrDefaultAsync(a => a.Id == accountId && a.DepotId == id);
        if (account is null) return Results.NotFound();

        var p = await db.DepotPermissions.FirstOrDefaultAsync(x => x.DepotId == id && x.AccountId == accountId);
        if (p is null)
        {
            p = new DepotPermission { DepotId = id, AccountId = accountId };
            db.DepotPermissions.Add(p);
        }

        var depAdmin = req.DepotAdmin;
        var schemes = req.Schemes || depAdmin;
        var routesEdit = req.RoutesEdit || req.ObjectsBind || depAdmin;
        var routesView = req.RoutesView || routesEdit || req.Trips || req.Tracking || depAdmin;
        p.DepotAdmin = depAdmin;
        p.Schemes = schemes;
        p.StopsCreate = req.StopsCreate || depAdmin;
        p.StopsEdit = req.StopsEdit || req.StopsDelete || depAdmin;
        p.StopsDelete = req.StopsDelete || depAdmin;
        p.RoutesView = routesView;
        p.RoutesEdit = routesEdit;
        p.ObjectsBind = req.ObjectsBind || depAdmin;
        p.Trips = req.Trips || depAdmin;
        p.Tracking = req.Tracking || depAdmin;
        p.RouteGroupId = depAdmin ? null : req.RouteGroupId;
        await db.SaveChangesAsync();
        return Results.Ok(new { p.Id, p.AccountId, p.DepotId, p.DepotAdmin, p.Schemes, p.StopsCreate, p.StopsEdit, p.StopsDelete, p.RoutesView, p.RoutesEdit, p.ObjectsBind, p.Trips, p.Tracking, p.RouteGroupId });
    }

    private static async Task<IResult> GetRouteGroups(long id, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id);
        var groups = await db.RouteGroups.AsNoTracking().Include(g => g.Routes).ThenInclude(r => r.Route)
            .Where(g => g.DepotId == id).OrderBy(g => g.Name).ToListAsync();
        return Results.Ok(groups.Select(g => new
        {
            g.Id, g.DepotId, g.Name,
            routeIds = g.Routes.Select(r => r.RouteId).ToList(),
            routes = g.Routes.Where(r => r.Route is not null).Select(r => new
            {
                r.Route!.Id, r.Route.Number, r.Route.Name, r.Route.TransportType, r.Route.IsEnabled
            }).ToList()
        }));
    }

    private static async Task<IResult> CreateRouteGroup(long id, [FromBody] RouteGroupRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var name = (req.Name ?? "").Trim();
        if (string.IsNullOrWhiteSpace(name)) return Results.Problem("Имя группы обязательно", statusCode: 400);
        if (await db.RouteGroups.AnyAsync(x => x.DepotId == id && x.Name == name))
            return Results.Problem("Группа с таким именем уже существует", statusCode: 409);
        var routeIds = await db.Routes.Where(r => r.DepotId == id && req.RouteIds.Contains(r.Id)).Select(r => r.Id).ToListAsync();
        var group = new RouteGroup { DepotId = id, Name = name };
        group.Routes = routeIds.Select(rid => new RouteGroupRoute { RouteId = rid }).ToList();
        db.RouteGroups.Add(group);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/depots/{id}/route-groups/{group.Id}", new { group.Id, group.Name, routeIds });
    }

    private static async Task<IResult> UpdateRouteGroup(long id, long gid, [FromBody] RouteGroupRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var group = await db.RouteGroups.Include(g => g.Routes).FirstOrDefaultAsync(g => g.Id == gid && g.DepotId == id);
        if (group is null) return Results.NotFound();
        var name = (req.Name ?? "").Trim();
        if (string.IsNullOrWhiteSpace(name)) return Results.Problem("Имя группы обязательно", statusCode: 400);
        if (await db.RouteGroups.AnyAsync(x => x.DepotId == id && x.Name == name && x.Id != gid))
            return Results.Problem("Группа с таким именем уже существует", statusCode: 409);
        group.Name = name;
        db.RouteGroupRoutes.RemoveRange(group.Routes);
        var routeIds = await db.Routes.Where(r => r.DepotId == id && req.RouteIds.Contains(r.Id)).Select(r => r.Id).ToListAsync();
        group.Routes = routeIds.Select(rid => new RouteGroupRoute { RouteGroupId = gid, RouteId = rid }).ToList();
        db.RouteGroupRoutes.AddRange(group.Routes);
        await db.SaveChangesAsync();
        return Results.Ok(new { group.Id, group.Name, routeIds });
    }

    private static async Task<IResult> DeleteRouteGroup(long id, long gid, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var group = await db.RouteGroups.FirstOrDefaultAsync(g => g.Id == gid && g.DepotId == id);
        if (group is null) return Results.NotFound();
        var perms = await db.DepotPermissions.Where(p => p.RouteGroupId == gid).ToListAsync();
        foreach (var p in perms) p.RouteGroupId = null;
        db.RouteGroups.Remove(group);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> GetLocatorLinks(long id, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var groups = await db.RouteGroups.AsNoTracking().Where(g => g.DepotId == id).ToDictionaryAsync(g => g.Id, g => g.Name);
        var links = await db.LocatorLinks.AsNoTracking().Where(l => l.DepotId == id).OrderBy(l => l.Id).ToListAsync();
        return Results.Ok(links.Select(l => new LocatorLinkDto(
            l.Id, l.DepotId, l.Title, l.RouteGroupId,
            l.RouteGroupId is long g && groups.TryGetValue(g, out var n) ? n : null,
            l.Token, l.LastUsedAtUtc, l.Visits, l.CreatedAtUtc)));
    }

    private static async Task<IResult> CreateLocatorLink(long id, [FromBody] LocatorLinkRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var link = new LocatorLink
        {
            DepotId = id, Title = (req.Title ?? "").Trim(),
            RouteGroupId = req.RouteGroupId,
            Token = PasswordHasher.RandomToken(9).ToLowerInvariant()
        };
        db.LocatorLinks.Add(link);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/locator/{link.Token}", new LocatorLinkDto(link.Id, id, link.Title, link.RouteGroupId, null, link.Token, null, 0, link.CreatedAtUtc));
    }

    private static async Task<IResult> UpdateLocatorLink(long id, [FromBody] LocatorLinkRequest req, AppDbContext db, RequestUser ru)
    {
        var link = await db.LocatorLinks.FirstOrDefaultAsync(x => x.Id == id);
        if (link is null) return Results.NotFound();
        await ru.RequireDepotAsync(link.DepotId, p => p.IsAdmin);
        link.Title = (req.Title ?? link.Title).Trim();
        link.RouteGroupId = req.RouteGroupId;
        await db.SaveChangesAsync();
        return Results.Ok(new { link.Id, link.Title, link.RouteGroupId });
    }

    private static async Task<IResult> DeleteLocatorLink(long id, AppDbContext db, RequestUser ru)
    {
        var link = await db.LocatorLinks.FirstOrDefaultAsync(x => x.Id == id);
        if (link is null) return Results.NotFound();
        await ru.RequireDepotAsync(link.DepotId, p => p.IsAdmin);
        db.LocatorLinks.Remove(link);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> GetServerNotifications(long id, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        var list = await db.ServerNotifications.AsNoTracking().Where(x => x.DepotId == id).OrderBy(x => x.Id).ToListAsync();
        return Results.Ok(list.Select(ToDto));
    }

    private static ServerNotificationDto ToDto(ServerNotification x)
        => new(x.Id, x.DepotId, x.Name, x.Url, x.Method, x.EventTypesMask, x.IsActive, x.CreatedAtUtc, x.LastTriggeredAtUtc);

    private static int MaskFrom(int[]? eventTypes, int? mask)
        => mask ?? (eventTypes?.Aggregate(0, (a, b) => a | b) ?? 0);

    private static async Task<IResult> CreateServerNotification(long id, [FromBody] ServerNotificationRequest req, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(id, p => p.IsAdmin);
        if (string.IsNullOrWhiteSpace(req.Url)) return Results.Problem("URL обязателен", statusCode: 400);
        var n = new ServerNotification
        {
            DepotId = id, Name = string.IsNullOrWhiteSpace(req.Name) ? "NimBus notifications" : req.Name,
            Url = req.Url, Method = (req.Method ?? "POST").ToUpperInvariant(),
            EventTypesMask = MaskFrom(req.EventTypes, req.EventTypesMask), IsActive = req.IsActive ?? true
        };
        db.ServerNotifications.Add(n);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/server-notifications/{n.Id}", ToDto(n));
    }

    private static async Task<IResult> UpdateServerNotification(long id, [FromBody] ServerNotificationRequest req, AppDbContext db, RequestUser ru)
    {
        var n = await db.ServerNotifications.FirstOrDefaultAsync(x => x.Id == id);
        if (n is null) return Results.NotFound();
        await ru.RequireDepotAsync(n.DepotId, p => p.IsAdmin);
        if (!string.IsNullOrWhiteSpace(req.Name)) n.Name = req.Name!;
        if (!string.IsNullOrWhiteSpace(req.Url)) n.Url = req.Url!;
        if (!string.IsNullOrWhiteSpace(req.Method)) n.Method = req.Method.ToUpperInvariant();
        if (req.EventTypes is not null || req.EventTypesMask is not null) n.EventTypesMask = MaskFrom(req.EventTypes, req.EventTypesMask);
        if (req.IsActive is bool active) n.IsActive = active;
        await db.SaveChangesAsync();
        return Results.Ok(ToDto(n));
    }

    private static async Task<IResult> DeleteServerNotification(long id, AppDbContext db, RequestUser ru)
    {
        var n = await db.ServerNotifications.FirstOrDefaultAsync(x => x.Id == id);
        if (n is null) return Results.NotFound();
        await ru.RequireDepotAsync(n.DepotId, p => p.IsAdmin);
        db.ServerNotifications.Remove(n);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> GetSchemes(long depotId, AppDbContext db, RequestUser ru)
    {
        var perms = await ru.RequireDepotAsync(depotId);
        if (!(perms.Schemes || perms.IsAdmin)) return Results.Problem("Нет права на схемы действия", statusCode: 403);
        var list = await db.ActionSchemes.AsNoTracking().Where(s => s.DepotId == depotId).OrderBy(s => s.Name).ToListAsync();
        var counts = await db.Schedules.AsNoTracking().Where(s => s.SchemeId != null && s.Route!.DepotId == depotId)
            .GroupBy(s => s.SchemeId!.Value).Select(g => new { g.Key, Count = g.Count() }).ToListAsync();
        var map = counts.ToDictionary(x => x.Key, x => x.Count);
        return Results.Ok(list.Select(s => new SchemeDto(s.Id, s.DepotId, s.Name, s.InactiveDaysMask, s.SeasonStart, s.SeasonEnd, s.ExcludedDates, s.CreatedAtUtc, map.GetValueOrDefault(s.Id))));
    }

    private static string JoinDates(string[]? dates)
        => string.Join(",", (dates ?? Array.Empty<string>()).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).Distinct());

    private static async Task<IResult> CreateScheme([FromBody] SchemeRequest req, long depotId, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var perms = await ru.RequireDepotAsync(depotId, p => p.Schemes || p.IsAdmin);
        var name = (req.Name ?? "").Trim();
        if (string.IsNullOrWhiteSpace(name)) return Results.Problem("Имя схемы обязательно", statusCode: 400);
        if (await db.ActionSchemes.AnyAsync(x => x.DepotId == depotId && x.Name == name))
            return Results.Problem("Схема с таким именем уже существует", statusCode: 409);
        var s = new ActionScheme
        {
            DepotId = depotId, Name = name, InactiveDaysMask = req.InactiveDaysMask ?? 0,
            SeasonStart = req.SeasonStart, SeasonEnd = req.SeasonEnd, ExcludedDates = JoinDates(req.ExcludedDates)
        };
        db.ActionSchemes.Add(s);
        db.AuditLogs.Add(new AuditLog { AccountId = account.Id, Action = "create", EntityType = "ActionScheme", Details = s.Name });
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/action-schemes/{s.Id}", new SchemeDto(s.Id, s.DepotId, s.Name, s.InactiveDaysMask, s.SeasonStart, s.SeasonEnd, s.ExcludedDates, s.CreatedAtUtc, 0));
    }

    private static async Task<IResult> UpdateScheme(long id, [FromBody] SchemeRequest req, AppDbContext db, RequestUser ru)
    {
        var s = await db.ActionSchemes.FirstOrDefaultAsync(x => x.Id == id);
        if (s is null) return Results.NotFound();
        await ru.RequireDepotAsync(s.DepotId, p => p.Schemes || p.IsAdmin);
        var name = (req.Name ?? "").Trim();
        if (string.IsNullOrWhiteSpace(name)) return Results.Problem("Имя схемы обязательно", statusCode: 400);
        if (await db.ActionSchemes.AnyAsync(x => x.DepotId == s.DepotId && x.Name == name && x.Id != id))
            return Results.Problem("Схема с таким именем уже существует", statusCode: 409);
        s.Name = name;
        if (req.InactiveDaysMask is int m) s.InactiveDaysMask = m;
        s.SeasonStart = req.SeasonStart;
        s.SeasonEnd = req.SeasonEnd;
        s.ExcludedDates = JoinDates(req.ExcludedDates);
        await db.SaveChangesAsync();
        return Results.Ok(new SchemeDto(s.Id, s.DepotId, s.Name, s.InactiveDaysMask, s.SeasonStart, s.SeasonEnd, s.ExcludedDates, s.CreatedAtUtc, 0));
    }

    private static async Task<IResult> DeleteScheme(long id, AppDbContext db, RequestUser ru)
    {
        var s = await db.ActionSchemes.FirstOrDefaultAsync(x => x.Id == id);
        if (s is null) return Results.NotFound();
        await ru.RequireDepotAsync(s.DepotId, p => p.Schemes || p.IsAdmin);
        var scheduleIds = await db.Schedules.Where(x => x.SchemeId == id).Select(x => x.Id).ToListAsync();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        if (scheduleIds.Count > 0)
        {
            var futureTrips = await db.Trips.Where(t => t.ScheduleId != null && scheduleIds.Contains(t.ScheduleId.Value) &&
                                                        t.Date >= today && t.Status == TripStatus.Planned).ToListAsync();
            db.Trips.RemoveRange(futureTrips);
            var releases = await db.Releases.Include(r => r.Schedules).Where(r => r.SchemeId == id).ToListAsync();
            db.Schedules.RemoveRange(await db.Schedules.Where(x => scheduleIds.Contains(x.Id)).ToListAsync());
            await db.SaveChangesAsync();
            foreach (var r in releases.Where(r => r.Schedules.Count == 0)) db.Releases.Remove(r);
        }
        db.ActionSchemes.Remove(s);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }
}
