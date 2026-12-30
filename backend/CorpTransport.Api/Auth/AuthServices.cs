using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.Extensions.Options;

namespace CorpTransport.Api.Auth;

public static class PasswordHasher
{
    public static string Hash(string password)
    {
        const int iterations = 100_000;
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, 32);
        return $"PBKDF2${iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string password, string stored)
    {
        try
        {
            var parts = stored.Split('$');
            if (parts.Length != 4 || parts[0] != "PBKDF2") return false;
            var iterations = int.Parse(parts[1]);
            var salt = Convert.FromBase64String(parts[2]);
            var expected = Convert.FromBase64String(parts[3]);
            var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch
        {
            return false;
        }
    }

    public static string Sha256(string value)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

    public static string RandomToken(int bytes = 32)
        => Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes))
            .Replace("+", "-").Replace("/", "_").Replace("=", "");
}

public class JwtOptions
{
    public string Issuer { get; set; } = "CorpTransport";
    public string Audience { get; set; } = "CorpTransport.Client";
    public string Key { get; set; } = "";
    public int AccessTokenMinutes { get; set; } = 240;
    public int RefreshTokenDays { get; set; } = 14;
}

public class JwtService(IOptions<JwtOptions> options)
{
    private readonly JwtOptions _o = options.Value;

    public string CreateAccessToken(Account account)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, account.Id.ToString()),
            new(ClaimTypes.Name, account.Login),
            new(ClaimTypes.Role, account.Role),
            new("name", account.Name),
            new("depotId", account.DepotId?.ToString() ?? "")
        };
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_o.Key));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var token = new JwtSecurityToken(
            issuer: _o.Issuer,
            audience: _o.Audience,
            claims: claims,
            expires: DateTime.UtcNow.AddMinutes(_o.AccessTokenMinutes),
            signingCredentials: creds);
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    public (string Token, string Hash, DateTime Expires) CreateRefreshToken()
    {
        var token = PasswordHasher.RandomToken(48);
        return (token, PasswordHasher.Sha256(token), DateTime.UtcNow.AddDays(_o.RefreshTokenDays));
    }
}

public record EffectivePermissions(
    bool IsServiceAdmin,
    bool DepotAdmin,
    bool Schemes,
    bool StopsCreate,
    bool StopsEdit,
    bool StopsDelete,
    bool RoutesView,
    bool RoutesEdit,
    bool ObjectsBind,
    bool Trips,
    bool Tracking,
    long? RouteGroupId)
{
    public bool CanAccessRoutes => RoutesView || RoutesEdit || Trips || Tracking || ObjectsBind;
    public bool IsAdmin => IsServiceAdmin || DepotAdmin;
}

public class PermissionService(AppDbContext db)
{
    public async Task<EffectivePermissions> GetAsync(Account account, long depotId)
    {
        if (account.Role == "ServiceAdmin")
            return new EffectivePermissions(true, true, true, true, true, true, true, true, true, true, true, null);

        if (account.Role == "ChiefDispatcher" && account.DepotId == depotId)
            return new EffectivePermissions(false, true, true, true, true, true, true, true, true, true, true, null);

        var p = await db.DepotPermissions.AsNoTracking()
            .FirstOrDefaultAsync(x => x.AccountId == account.Id && x.DepotId == depotId);
        if (p is null)
            return new EffectivePermissions(false, false, false, false, false, false, false, false, false, false, false, null);

        return new EffectivePermissions(
            false, p.DepotAdmin, p.Schemes, p.StopsCreate, p.StopsEdit, p.StopsDelete,
            p.RoutesView, p.RoutesEdit, p.ObjectsBind, p.Trips, p.Tracking, p.RouteGroupId);
    }

    public async Task<HashSet<long>> GetVisibleRouteIdsAsync(Account account, long depotId, EffectivePermissions perms)
    {
        var q = db.Routes.AsNoTracking().Where(r => r.DepotId == depotId && !r.IsDeleted);
        if (!perms.IsAdmin && perms.RouteGroupId is long gid)
        {
            var ids = await db.RouteGroupRoutes.Where(x => x.RouteGroupId == gid).Select(x => x.RouteId).ToListAsync();
            return ids.ToHashSet();
        }
        return (await q.Select(x => x.Id).ToListAsync()).ToHashSet();
    }

    public static bool CanAccessRoute(EffectivePermissions perms, HashSet<long>? visibleRouteIds, long routeId)
        => perms.IsAdmin || visibleRouteIds is null || visibleRouteIds.Contains(routeId);

    public async Task<List<Depot>> GetAccessibleDepotsAsync(Account account)
    {
        if (account.Role == "ServiceAdmin")
            return await db.Depots.AsNoTracking().OrderBy(x => x.Name).ToListAsync();
        if (account.DepotId is null) return new List<Depot>();
        var own = await db.Depots.AsNoTracking().Where(x => x.Id == account.DepotId).ToListAsync();
        return own;
    }
}

public static class ClaimsExtensions
{
    public static long GetAccountId(this ClaimsPrincipal user)
    {
        var v = user.FindFirstValue(ClaimTypes.NameIdentifier);
        return long.TryParse(v, out var id) ? id : 0;
    }
}
