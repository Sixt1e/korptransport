using System.Text;
using CorpTransport.Api.Auth;
using CorpTransport.Api.Data;
using CorpTransport.Api.Endpoints;
using CorpTransport.Api.Hubs;
using CorpTransport.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<JwtOptions>(builder.Configuration.GetSection("Jwt"));
var connectionString = builder.Configuration.GetConnectionString("Default")
    ?? "Host=127.0.0.1;Port=5432;Database=korptransport;Username=postgres;Password=postgres";

builder.Services.AddDbContext<AppDbContext>(options => options.UseNpgsql(connectionString));
builder.Services.AddMemoryCache();
builder.Services.AddHttpContextAccessor();
builder.Services.AddHttpClient("webhooks", client => client.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddSingleton<JwtService>();
builder.Services.AddSingleton<WebhookService>();
builder.Services.AddScoped<PermissionService>();
builder.Services.AddScoped<RequestUser>();
builder.Services.AddScoped<TripGenerationService>();
builder.Services.AddScoped<TripTrackingService>();
builder.Services.AddScoped<CorpTransport.Api.Services.Telemetry.ITelemetryProvider, CorpTransport.Api.Services.Telemetry.SimulatedTelemetryProvider>();
builder.Services.AddHostedService<SimulationHostedService>();
builder.Services.AddSignalR();
builder.Services.AddProblemDetails();

var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>()
              ?? new[] { "http://localhost:4200", "http://127.0.0.1:4200" };
builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
    policy.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod().AllowCredentials()));

var jwtOptions = builder.Configuration.GetSection("Jwt").Get<JwtOptions>() ?? new JwtOptions();
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ValidIssuer = jwtOptions.Issuer,
        ValidAudience = jwtOptions.Audience,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtOptions.Key)),
        ClockSkew = TimeSpan.FromMinutes(1)
    };
    options.Events = new JwtBearerEvents
    {
        OnMessageReceived = context =>
        {
            var accessToken = context.Request.Query["access_token"];
            if (!string.IsNullOrEmpty(accessToken) && context.HttpContext.Request.Path.StartsWithSegments("/hubs"))
                context.Token = accessToken;
            return Task.CompletedTask;
        }
    };
});
builder.Services.AddAuthorization();

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "КорпТранспорт API", Version = "v1",
        Description = "Аналог NimBus: планирование, диспетчеризация и контроль рейсов пассажирского транспорта."
    });
    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Description = "JWT Bearer. Введите токен без префикса Bearer.",
        Name = "Authorization", In = ParameterLocation.Header, Type = SecuritySchemeType.Http,
        Scheme = "bearer", BearerFormat = "JWT"
    });
    options.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
            },
            Array.Empty<string>()
        }
    });
});

var app = builder.Build();

app.UseMiddleware<ErrorHandlingMiddleware>();
app.UseCors();
app.UseSwagger();
app.UseSwaggerUI();

app.UseAuthentication();
app.UseMiddleware<ApiKeyMiddleware>();
app.UseAuthorization();

app.MapGet("/", () => Results.Redirect("/swagger"));
app.MapGet("/health/live", () => Results.Ok(new { status = "ok", timestamp = DateTime.UtcNow }));
app.MapGet("/health/ready", async (AppDbContext db) =>
{
    var canConnect = await db.Database.CanConnectAsync();
    return canConnect ? Results.Ok(new { status = "ready" }) : Results.Problem("База данных недоступна", statusCode: 503);
});

app.MapAuthEndpoints();
app.MapDepotEndpoints();
app.MapStopEndpoints();
app.MapRouteEndpoints();
app.MapScheduleEndpoints();
app.MapReleaseEndpoints();
app.MapTripEndpoints();
app.MapTrackingEndpoints();
app.MapReportEndpoints();
app.MapLocatorEndpoints();
app.MapIntegrationEndpoints();
app.MapGtfsEndpoints();
app.MapDashboardEndpoints();
app.MapObjectEndpoints();

app.MapHub<TrackingHub>("/hubs/tracking");
app.MapHub<LocatorHub>("/hubs/locator");

await SeedData.SeedAsync(app.Services);

app.Run();
