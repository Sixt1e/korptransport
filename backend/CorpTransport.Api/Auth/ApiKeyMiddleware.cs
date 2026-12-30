using System.Security.Claims;
using CorpTransport.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Auth;

public class ApiKeyMiddleware(RequestDelegate next, ILogger<ApiKeyMiddleware> log)
{
    public async Task InvokeAsync(HttpContext context, AppDbContext db)
    {
        if (context.Request.Headers.TryGetValue("X-Api-Key", out var values) &&
            !string.IsNullOrWhiteSpace(values.ToString()))
        {
            var token = values.ToString().Trim();
            var hash = PasswordHasher.Sha256(token);
            var key = await db.ApiKeys.FirstOrDefaultAsync(k => k.KeyHash == hash);
            if (key is null)
            {
                await WriteError(context, "API-ключ не найден");
                return;
            }
            var account = await db.Accounts.FirstOrDefaultAsync(a => a.Id == key.AccountId && a.IsActive);
            if (account is null)
            {
                await WriteError(context, "Учётная запись API-ключа недоступна");
                return;
            }
            var last = key.LastUsedAtUtc ?? key.CreatedAtUtc;
            if (DateTime.UtcNow - last > TimeSpan.FromDays(10))
            {
                await WriteError(context, "API-ключ не использовался более 10 дней");
                return;
            }
            key.LastUsedAtUtc = DateTime.UtcNow;
            key.RequestCount++;
            await db.SaveChangesAsync();

            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, account.Id.ToString()),
                new Claim(ClaimTypes.Name, account.Login),
                new Claim(ClaimTypes.Role, account.Role),
                new Claim("name", account.Name),
                new Claim("depotId", account.DepotId?.ToString() ?? "")
            };
            context.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "ApiKey"));
        }
        await next(context);
    }

    private static async Task WriteError(HttpContext context, string message)
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        context.Response.ContentType = "application/problem+json";
        await context.Response.WriteAsJsonAsync(new
        {
            type = "about:blank", title = "Ошибка авторизации", status = 401, detail = message
        });
    }
}
