using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Services;

public class RequestUser(AppDbContext db, IHttpContextAccessor http, PermissionService permissions)
{
    public async Task<Account> RequireAccountAsync()
    {
        var id = http.HttpContext!.User.GetAccountId();
        if (id <= 0) throw new ApiException("Требуется авторизация", 401);
        var account = await db.Accounts.Include(x => x.Depot).FirstOrDefaultAsync(x => x.Id == id);
        if (account is null || !account.IsActive) throw new ApiException("Учётная запись не найдена или отключена", 401);
        return account;
    }

    public async Task<Account> RequireServiceAdminAsync()
    {
        var acc = await RequireAccountAsync();
        if (acc.Role != "ServiceAdmin") throw new ApiException("Требуются права администратора сервиса", 403);
        return acc;
    }

    public async Task<EffectivePermissions> RequireDepotAsync(long depotId, Func<EffectivePermissions, bool>? predicate = null)
    {
        var acc = await RequireAccountAsync();
        var perms = await permissions.GetAsync(acc, depotId);
        if (!perms.IsAdmin && acc.DepotId != depotId && acc.Role != "ServiceAdmin")
            throw new ApiException("Нет доступа к депо", 403);
        if (predicate is not null && !predicate(perms))
            throw new ApiException("Недостаточно прав", 403);
        return perms;
    }

    public async Task<MeDto> BuildMeAsync(Account account)
    {
        var depots = await permissions.GetAccessibleDepotsAsync(account);
        var list = new List<DepotAccessDto>();
        foreach (var d in depots)
        {
            var p = await permissions.GetAsync(account, d.Id);
            var active = account.DepotId == d.Id ? account.IsDepotActive :
                await db.Accounts.Where(a => a.DepotId == d.Id).OrderBy(a => a.Id).Select(a => a.IsDepotActive).FirstOrDefaultAsync();
            list.Add(new DepotAccessDto(
                d.Id, d.Name, d.Timezone, d.DstMode, d.Online20Enabled, d.ActivationType, d.ActivationOffsetMinutes,
                active, p.IsAdmin, p.DepotAdmin, p.Schemes, p.StopsCreate, p.StopsEdit, p.StopsDelete,
                p.RoutesView, p.RoutesEdit, p.ObjectsBind, p.Trips, p.Tracking, p.RouteGroupId));
        }

        var settings = await db.UserSettings.FirstOrDefaultAsync(x => x.AccountId == account.Id);
        if (settings is null)
        {
            settings = new UserSettings { AccountId = account.Id };
            db.UserSettings.Add(settings);
            await db.SaveChangesAsync();
        }

        var depotIds = list.Select(x => x.Id).ToList();
        var unread = await db.Notifications.CountAsync(n =>
            !n.IsRead && depotIds.Contains(n.DepotId) && (n.AccountId == null || n.AccountId == account.Id));

        return new MeDto(
            account.Id, account.Login, account.Name, account.Role, account.DepotId, account.Depot?.Name,
            account.Role == "ServiceAdmin", account.IsDepotActive, list,
            new UserSettingsDto(settings.AccountId, settings.Language, settings.DateFormat, settings.Tooltips,
                settings.DeveloperMode, settings.DeviationMinutes, settings.StaleMinutes,
                settings.NotificationTypesMask, settings.InAppNotifications, settings.CompletionThresholdPercent,
                settings.SelectedDepotId),
            unread);
    }
}
