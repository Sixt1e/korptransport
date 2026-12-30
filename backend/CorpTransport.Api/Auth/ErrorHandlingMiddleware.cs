using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace CorpTransport.Api.Auth;

public class ErrorHandlingMiddleware(RequestDelegate next, ILogger<ErrorHandlingMiddleware> log)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (ApiException ex)
        {
            if (context.Response.HasStarted) throw;
            context.Response.Clear();
            context.Response.StatusCode = ex.StatusCode;
            context.Response.ContentType = "application/problem+json";
            await context.Response.WriteAsJsonAsync(new ProblemDetails
            {
                Status = ex.StatusCode, Title = "Ошибка запроса", Detail = ex.Message, Type = "about:blank"
            });
        }
        catch (Exception ex)
        {
            log.LogError(ex, "Необработанная ошибка API");
            if (context.Response.HasStarted) throw;
            context.Response.Clear();
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            context.Response.ContentType = "application/problem+json";
            await context.Response.WriteAsJsonAsync(new ProblemDetails
            {
                Status = 500, Title = "Внутренняя ошибка сервера",
                Detail = context.RequestServices.GetService<IHostEnvironment>()?.IsDevelopment() == true ? ex.Message : null,
                Type = "about:blank"
            });
        }
    }
}
