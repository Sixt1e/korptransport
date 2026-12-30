using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public record LoginRequest(string Login, string Password);
public record RefreshRequest(string RefreshToken);
public record CreateAccountRequest(string Login, string Name, string Password, string Role, long? ParentId, string? DepotName, long? DepotId);
public record UpdateAccountRequest(string? Name, string? Role, string? Password, bool? IsActive);

public static class AuthEndpoints
{
    public static void MapAuthEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/auth");
        g.MapPost("/login", Login).AllowAnonymous();
        g.MapPost("/refresh", Refresh).AllowAnonymous();
        g.MapPost("/logout", Logout).AllowAnonymous();
        g.MapGet("/me", Me).RequireAuthorization();

        var a = app.MapGroup("/api/v1/accounts").RequireAuthorization();
        a.MapGet("/tree", Tree);
        a.MapPost("", Create);
        a.MapPut("/{id:long}", Update);
        a.MapPost("/{id:long}/activate-depot", (long id, HttpContext ctx, AppDbContext db, RequestUser ru) => SetDepotActive(id, true, ctx, db, ru));
        a.MapPost("/{id:long}/deactivate-depot", (long id, HttpContext ctx, AppDbContext db, RequestUser ru) => SetDepotActive(id, false, ctx, db, ru));
    }

    private static async Task<IResult> Login([FromBody] LoginRequest req, AppDbContext db, JwtService jwt, RequestUser ru, ILoggerFactory lf)
    {
        var log = lf.CreateLogger("Auth");
        var login = (req.Login ?? "").Trim().ToLowerInvariant();
        var account = await db.Accounts.Include(x => x.Depot).FirstOrDefaultAsync(x => x.Login.ToLower() == login);
        if (account is null || !account.IsActive || !PasswordHasher.Verify(req.Password ?? "", account.PasswordHash))
        {
            log.LogWarning("Неудачная попытка входа: {Login}", login);
            return Results.Problem("Неверный логин или пароль", statusCode: 401, title: "Ошибка авторизации");
        }

        var access = jwt.CreateAccessToken(account);
        var (refresh, hash, expires) = jwt.CreateRefreshToken();
        account.RefreshTokenHash = hash;
        account.RefreshTokenExpiresAtUtc = expires;
        await db.SaveChangesAsync();

        var me = await ru.BuildMeAsync(account);
        return Results.Ok(new LoginResponse(access, refresh, me));
    }

    private static async Task<IResult> Refresh([FromBody] RefreshRequest req, AppDbContext db, JwtService jwt, RequestUser ru)
    {
        var hash = PasswordHasher.Sha256(req.RefreshToken ?? "");
        var account = await db.Accounts.Include(x => x.Depot).FirstOrDefaultAsync(x => x.RefreshTokenHash == hash);
        if (account is null || !account.IsActive || account.RefreshTokenExpiresAtUtc is null ||
            account.RefreshTokenExpiresAtUtc < DateTime.UtcNow)
            return Results.Problem("Refresh-токен недействителен", statusCode: 401, title: "Ошибка авторизации");

        var access = jwt.CreateAccessToken(account);
        var (refresh, newHash, expires) = jwt.CreateRefreshToken();
        account.RefreshTokenHash = newHash;
        account.RefreshTokenExpiresAtUtc = expires;
        await db.SaveChangesAsync();
        var me = await ru.BuildMeAsync(account);
        return Results.Ok(new LoginResponse(access, refresh, me));
    }

    private static async Task<IResult> Logout([FromBody] RefreshRequest req, AppDbContext db)
    {
        var hash = PasswordHasher.Sha256(req.RefreshToken ?? "");
        var account = await db.Accounts.FirstOrDefaultAsync(x => x.RefreshTokenHash == hash);
        if (account is not null)
        {
            account.RefreshTokenHash = null;
            account.RefreshTokenExpiresAtUtc = null;
            await db.SaveChangesAsync();
        }
        return Results.NoContent();
    }

    private static async Task<IResult> Me(RequestUser ru)
    {
        var account = await ru.RequireAccountAsync();
        return Results.Ok(await ru.BuildMeAsync(account));
    }

    private static async Task<IResult> Tree(HttpContext ctx, AppDbContext db, RequestUser ru)
    {
        var actor = await ru.RequireAccountAsync();
        if (actor.Role != "ServiceAdmin" && actor.Role != "ChiefDispatcher")
            return Results.Problem("Недостаточно прав", statusCode: 403);

        var all = await db.Accounts.AsNoTracking().Include(x => x.Depot)
            .OrderBy(x => x.Id).ToListAsync();

        HashSet<long> visible;
        if (actor.Role == "ServiceAdmin")
        {
            visible = all.Where(x => x.Id != actor.Id).Select(x => x.Id).ToHashSet();
        }
        else
        {
            visible = Descendants(all, actor.Id);
        }

        var accounts = all.Where(x => visible.Contains(x.Id)).ToList();
        var perms = await db.DepotPermissions.AsNoTracking().ToListAsync();
        var groups = await db.RouteGroups.AsNoTracking().ToDictionaryAsync(x => x.Id, x => x.Name);
        var result = accounts.Select(x => ToDto(x, perms, groups)).ToList();
        return Results.Ok(result);
    }

    private static HashSet<long> Descendants(List<Account> all, long rootId)
    {
        var set = new HashSet<long>();
        var queue = new Queue<long>();
        queue.Enqueue(rootId);
        while (queue.Count > 0)
        {
            var id = queue.Dequeue();
            foreach (var child in all.Where(x => x.ParentId == id))
            {
                if (set.Add(child.Id)) queue.Enqueue(child.Id);
            }
        }
        return set;
    }

    private static AccountDto ToDto(Account x, List<DepotPermission> perms, Dictionary<long, string> groups)
        => new(x.Id, x.Login, x.Name, x.Role, x.ParentId, x.DepotId, x.Depot?.Name,
            x.IsDepotActive, x.IsActive,
            perms.Where(p => p.AccountId == x.Id).Select(p => new PermissionDto(
                p.Id, p.DepotId, p.AccountId, x.Name, x.Login, x.Role,
                p.DepotAdmin, p.Schemes, p.StopsCreate, p.StopsEdit, p.StopsDelete,
                p.RoutesView, p.RoutesEdit, p.ObjectsBind, p.Trips, p.Tracking,
                p.RouteGroupId, p.RouteGroupId is long g && groups.TryGetValue(g, out var n) ? n : null)).ToList());

    private static async Task<IResult> Create([FromBody] CreateAccountRequest req, AppDbContext db, RequestUser ru)
    {
        var actor = await ru.RequireAccountAsync();
        if (actor.Role != "ServiceAdmin" && actor.Role != "ChiefDispatcher" && actor.Role != "Dispatcher")
            return Results.Problem("Недостаточно прав", statusCode: 403);
        var login = (req.Login ?? "").Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(login) || string.IsNullOrWhiteSpace(req.Password))
            return Results.Problem("Логин и пароль обязательны", statusCode: 400);
        if (await db.Accounts.AnyAsync(x => x.Login.ToLower() == login))
            return Results.Problem("Логин уже занят", statusCode: 409);

        long? depotId = req.DepotId ?? actor.DepotId;
        if (depotId is null && !string.IsNullOrWhiteSpace(req.DepotName))
        {
            var depot = new Depot
            {
                Name = req.DepotName!.Trim(), CompanyName = req.DepotName!.Trim(),
                Timezone = "Europe/Moscow", Online20Enabled = true
            };
            db.Depots.Add(depot);
            await db.SaveChangesAsync();
            depotId = depot.Id;
        }

        var account = new Account
        {
            Login = login, Name = string.IsNullOrWhiteSpace(req.Name) ? login : req.Name,
            Role = string.IsNullOrWhiteSpace(req.Role) ? "Dispatcher" : req.Role,
            PasswordHash = PasswordHasher.Hash(req.Password), ParentId = req.ParentId ?? actor.Id,
            DepotId = depotId, IsDepotActive = true, IsActive = true
        };
        db.Accounts.Add(account);
        await db.SaveChangesAsync();
        db.UserSettings.Add(new UserSettings { AccountId = account.Id, SelectedDepotId = depotId });

        if (depotId is long did && !await db.DepotPermissions.AnyAsync(p => p.AccountId == account.Id && p.DepotId == did))
        {
            db.DepotPermissions.Add(new DepotPermission
            {
                DepotId = did, AccountId = account.Id,
                DepotAdmin = account.Role == "ChiefDispatcher",
                Schemes = account.Role == "ChiefDispatcher",
                StopsCreate = true, StopsEdit = true, StopsDelete = account.Role == "ChiefDispatcher",
                RoutesView = true, RoutesEdit = account.Role == "ChiefDispatcher",
                ObjectsBind = account.Role == "ChiefDispatcher",
                Trips = true, Tracking = true
            });
        }
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/accounts/{account.Id}", new { account.Id, account.Login, account.Name });
    }

    private static async Task<IResult> Update(long id, [FromBody] UpdateAccountRequest req, AppDbContext db, RequestUser ru)
    {
        var actor = await ru.RequireAccountAsync();
        var target = await db.Accounts.FindAsync(id);
        if (target is null) return Results.NotFound();
        if (actor.Role != "ServiceAdmin" && target.ParentId != actor.Id && target.Id != actor.Id)
            return Results.Problem("Недостаточно прав", statusCode: 403);
        if (!string.IsNullOrWhiteSpace(req.Name)) target.Name = req.Name!;
        if (!string.IsNullOrWhiteSpace(req.Role)) target.Role = req.Role!;
        if (!string.IsNullOrWhiteSpace(req.Password)) target.PasswordHash = PasswordHasher.Hash(req.Password!);
        if (req.IsActive is bool active) target.IsActive = active;
        await db.SaveChangesAsync();
        return Results.Ok(new { target.Id, target.Login, target.Name, target.Role, target.IsActive });
    }

    private static async Task<IResult> SetDepotActive(long id, bool active, HttpContext ctx, AppDbContext db, RequestUser ru)
    {
        var actor = await ru.RequireAccountAsync();
        var target = await db.Accounts.Include(x => x.Depot).FirstOrDefaultAsync(x => x.Id == id);
        if (target is null) return Results.NotFound();
        if (actor.Role != "ServiceAdmin" && target.ParentId != actor.Id)
            return Results.Problem("Активировать можно только нижестоящую учётную запись", statusCode: 403);
        if (target.DepotId is null) return Results.Problem("Учётная запись не привязана к депо", statusCode: 400);
        target.IsDepotActive = active;
        await db.SaveChangesAsync();
        return Results.Ok(new { target.Id, target.IsDepotActive, target.DepotId, target.Name });
    }
}
