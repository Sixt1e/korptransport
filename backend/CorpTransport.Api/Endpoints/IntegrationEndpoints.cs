using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record NotificationSettingsRequest(int? NotificationTypesMask, bool? InAppNotifications);

public static class IntegrationEndpoints
{
    public static void MapIntegrationEndpoints(this WebApplication app)
    {
        var k = app.MapGroup("/api/v1/api-keys").RequireAuthorization();
        k.MapGet("", ListKeys);
        k.MapPost("", CreateKey);
        k.MapDelete("/{id:long}", DeleteKey);
        k.MapGet("/{id:long}/stats", KeyStats);

        var u = app.MapGroup("/api/v1/users/me").RequireAuthorization();
        u.MapGet("/settings", GetSettings);
        u.MapPut("/settings", UpdateSettings);
        u.MapPut("/notification-settings", UpdateNotificationSettings);
    }

    private static bool IsValid(ApiKey key)
        => DateTime.UtcNow - (key.LastUsedAtUtc ?? key.CreatedAtUtc) <= TimeSpan.FromDays(10);

    private static ApiKeyDto ToDto(ApiKey k) => new(k.Id, k.Description, k.Prefix, k.Permissions,
        k.CreatedAtUtc, k.LastUsedAtUtc, k.RequestCount, IsValid(k));

    private static async Task<IResult> ListKeys(AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var keys = await db.ApiKeys.AsNoTracking().Where(k => k.AccountId == account.Id)
            .OrderByDescending(k => k.CreatedAtUtc).ToListAsync();
        return Results.Ok(keys.Select(ToDto));
    }

    private static async Task<IResult> CreateKey([FromBody] ApiKeyCreateRequest req, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var token = "ct_" + PasswordHasher.RandomToken(32);
        var key = new ApiKey
        {
            AccountId = account.Id, Description = string.IsNullOrWhiteSpace(req.Description) ? "API-ключ" : req.Description,
            KeyHash = PasswordHasher.Sha256(token), Prefix = token[..12],
            Permissions = string.Join(",", (req.Permissions ?? Array.Empty<string>()).Distinct())
        };
        db.ApiKeys.Add(key);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/api-keys/{key.Id}", new { key.Id, token, key.Prefix, key.Description, key.Permissions });
    }

    private static async Task<IResult> DeleteKey(long id, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var key = await db.ApiKeys.FirstOrDefaultAsync(k => k.Id == id && k.AccountId == account.Id);
        if (key is null) return Results.NotFound();
        db.ApiKeys.Remove(key);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> KeyStats(long id, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var key = await db.ApiKeys.AsNoTracking().FirstOrDefaultAsync(k => k.Id == id && k.AccountId == account.Id);
        if (key is null) return Results.NotFound();
        return Results.Ok(new { key.Id, key.RequestCount, key.LastUsedAtUtc, isValid = IsValid(key) });
    }

    private static async Task<UserSettings> GetOrCreate(long accountId, AppDbContext db)
    {
        var settings = await db.UserSettings.FirstOrDefaultAsync(x => x.AccountId == accountId);
        if (settings is null)
        {
            settings = new UserSettings { AccountId = accountId };
            db.UserSettings.Add(settings);
            await db.SaveChangesAsync();
        }
        return settings;
    }

    private static UserSettingsDto Dto(UserSettings s) => new(s.AccountId, s.Language, s.DateFormat, s.Tooltips,
        s.DeveloperMode, s.DeviationMinutes, s.StaleMinutes, s.NotificationTypesMask, s.InAppNotifications,
        s.CompletionThresholdPercent, s.SelectedDepotId);

    private static async Task<IResult> GetSettings(AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var settings = await GetOrCreate(account.Id, db);
        return Results.Ok(Dto(settings));
    }

    private static async Task<IResult> UpdateSettings([FromBody] UserSettingsUpdateRequest req, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var settings = await GetOrCreate(account.Id, db);

        var trackingChanged = req.DeviationMinutes is not null || req.StaleMinutes is not null ||
                              req.NotificationTypesMask is not null || req.InAppNotifications is not null ||
                              req.CompletionThresholdPercent is not null;
        if (trackingChanged)
        {
            var depotId = req.SelectedDepotId ?? settings.SelectedDepotId ?? account.DepotId;
            if (depotId is null) return Results.Problem("Не выбрано депо", statusCode: 400);
            var perms = await ru.RequireDepotAsync(depotId.Value, p => p.Tracking || p.IsAdmin);
            if (!perms.Tracking && !perms.IsAdmin) return Results.Problem("Настройки слежения доступны с правом Tracking", statusCode: 403);
        }
        if (req.SelectedDepotId is long selected)
        {
            var me = await ru.BuildMeAsync(account);
            if (me.Depots.All(d => d.Id != selected)) return Results.Problem("Депо недоступно", statusCode: 403);
            settings.SelectedDepotId = selected;
        }
        if (req.Language is "ru" or "en") settings.Language = req.Language!;
        if (!string.IsNullOrWhiteSpace(req.DateFormat)) settings.DateFormat = req.DateFormat!;
        if (req.Tooltips is bool tt) settings.Tooltips = tt;
        if (req.DeveloperMode is bool dm) settings.DeveloperMode = dm;
        if (req.DeviationMinutes is int dev)
        {
            if (dev < 0 || dev > 120) return Results.Problem("Допустимое отклонение должно быть от 0 до 120 минут", statusCode: 400);
            settings.DeviationMinutes = dev;
        }
        if (req.StaleMinutes is int stale)
        {
            if (stale < 1 || stale > 240) return Results.Problem("Время неактуальности должно быть от 1 до 240 минут", statusCode: 400);
            settings.StaleMinutes = stale;
        }
        if (req.NotificationTypesMask is int mask) settings.NotificationTypesMask = mask;
        if (req.InAppNotifications is bool inApp) settings.InAppNotifications = inApp;
        if (req.CompletionThresholdPercent is int pct)
        {
            if (pct < 0 || pct > 100) return Results.Problem("Порог выполнения должен быть от 0 до 100%", statusCode: 400);
            settings.CompletionThresholdPercent = pct;
        }
        await db.SaveChangesAsync();
        return Results.Ok(Dto(settings));
    }

    private static async Task<IResult> UpdateNotificationSettings([FromBody] NotificationSettingsRequest req, AppDbContext db, RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        var settings = await GetOrCreate(account.Id, db);
        if (req.NotificationTypesMask is int mask) settings.NotificationTypesMask = mask;
        if (req.InAppNotifications is bool inApp) settings.InAppNotifications = inApp;
        await db.SaveChangesAsync();
        return Results.Ok(Dto(settings));
    }
}
