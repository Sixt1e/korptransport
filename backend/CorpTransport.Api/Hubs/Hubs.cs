using CorpTransport.Api.Data;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;

namespace CorpTransport.Api.Hubs;

[Authorize]
public class TrackingHub(AppDbContext db) : Hub
{
    public async Task SubscribeToDepot(long depotId)
    {
        var idText = Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        if (!long.TryParse(idText, out var accountId)) throw new HubException("Требуется авторизация");
        var account = await db.Accounts.AsNoTracking().FirstOrDefaultAsync(x => x.Id == accountId);
        if (account is null) throw new HubException("Учётная запись не найдена");
        if (account.Role != "ServiceAdmin" && account.DepotId != depotId)
            throw new HubException("Нет доступа к депо");
        await Groups.AddToGroupAsync(Context.ConnectionId, $"depot:{depotId}");
    }

    public Task UnsubscribeFromDepot(long depotId)
        => Groups.RemoveFromGroupAsync(Context.ConnectionId, $"depot:{depotId}");
}

public class LocatorHub(AppDbContext db) : Hub
{
    public async Task Subscribe(string token)
    {
        var exists = await db.LocatorLinks.AsNoTracking().AnyAsync(x => x.Token == token);
        if (!exists) throw new HubException("Ссылка локатора не найдена");
        await Groups.AddToGroupAsync(Context.ConnectionId, $"locator:{token}");
    }

    public Task Unsubscribe(string token)
        => Groups.RemoveFromGroupAsync(Context.ConnectionId, $"locator:{token}");
}
