using CorpTransport.Api.Data;
using CorpTransport.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Endpoints;

public static class ObjectEndpoints
{
    public static void MapObjectEndpoints(this WebApplication app)
    {
        app.MapGet("/api/v1/objects", Objects).RequireAuthorization();
    }

    private static async Task<IResult> Objects(long depotId, AppDbContext db, RequestUser ru)
    {
        await ru.RequireDepotAsync(depotId);
        var groups = await db.TelemetryGroups.AsNoTracking().OrderBy(g => g.Name).ToListAsync();
        var objects = await db.TelemetryObjects.AsNoTracking().Where(o => o.IsActive).OrderBy(o => o.Name).ToListAsync();
        return Results.Ok(new
        {
            objects = objects.Select(o => new
            {
                o.Id, o.Name, o.GroupId,
                groupName = o.GroupId is null ? null : groups.FirstOrDefault(g => g.Id == o.GroupId)?.Name
            }),
            groups = groups.Select(g => new { g.Id, g.Name })
        });
    }
}
