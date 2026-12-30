using CorpTransport.Api.Data;
using CorpTransport.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Services.Telemetry;

public record TelemetryObjectInfo(string Id, string Name, string? GroupId);
public record TelemetryGroupInfo(string Id, string Name);
public record TelemetryMessageDto(string ObjectId, DateTime TimestampUtc, double Lat, double Lon, double Speed, double Course);

/// <summary>
/// Provider-agnostic telemetry boundary. The rest of the system depends on this interface,
/// so GlonassSoft can be replaced by another vendor without touching the tracking engine.
/// </summary>
public interface ITelemetryProvider
{
    Task<IReadOnlyList<TelemetryObjectInfo>> GetObjectsAsync(CancellationToken ct = default);
    Task<IReadOnlyList<TelemetryGroupInfo>> GetGroupsAsync(CancellationToken ct = default);
    Task<IReadOnlyList<TelemetryMessageDto>> GetMessagesAsync(string objectId, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default);
    IAsyncEnumerable<TelemetryMessageDto> SubscribeAsync(CancellationToken ct = default);
}

/// <summary>
/// Demo implementation backed by the same database tables that the simulator feeds.
/// A real integration would call GlonassSoft REST/WebSocket endpoints here.
/// </summary>
public class SimulatedTelemetryProvider(AppDbContext db) : ITelemetryProvider
{
    public async Task<IReadOnlyList<TelemetryObjectInfo>> GetObjectsAsync(CancellationToken ct = default)
        => await db.TelemetryObjects.AsNoTracking()
            .Select(o => new TelemetryObjectInfo(o.Id, o.Name, o.GroupId)).ToListAsync(ct);

    public async Task<IReadOnlyList<TelemetryGroupInfo>> GetGroupsAsync(CancellationToken ct = default)
        => await db.TelemetryGroups.AsNoTracking()
            .Select(g => new TelemetryGroupInfo(g.Id, g.Name)).ToListAsync(ct);

    public async Task<IReadOnlyList<TelemetryMessageDto>> GetMessagesAsync(
        string objectId, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default)
        => await db.TelemetryMessages.AsNoTracking()
            .Where(m => m.ObjectId == objectId && m.TimestampUtc >= fromUtc && m.TimestampUtc <= toUtc)
            .OrderBy(m => m.TimestampUtc)
            .Select(m => new TelemetryMessageDto(m.ObjectId, m.TimestampUtc, m.Lat, m.Lon, m.Speed, m.Course))
            .ToListAsync(ct);

    public async IAsyncEnumerable<TelemetryMessageDto> SubscribeAsync(
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        await Task.CompletedTask;
        yield break;
    }
}

/// <summary>
/// Placeholder for the vendor-specific GlonassSoft client. The API contract and credentials
/// are environment-specific; polling/WebSocket details are deliberately isolated here.
/// </summary>
public class GlonassSoftTelemetryProvider : ITelemetryProvider
{
    private static NotSupportedException NotConfigured()
        => new("GlonassSoft API не настроен. Укажите GlonassSoft:BaseUrl и GlonassSoft:Token и реализуйте вызовы REST/WebSocket.");

    public Task<IReadOnlyList<TelemetryObjectInfo>> GetObjectsAsync(CancellationToken ct = default) => throw NotConfigured();
    public Task<IReadOnlyList<TelemetryGroupInfo>> GetGroupsAsync(CancellationToken ct = default) => throw NotConfigured();
    public Task<IReadOnlyList<TelemetryMessageDto>> GetMessagesAsync(string objectId, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default) => throw NotConfigured();
    public IAsyncEnumerable<TelemetryMessageDto> SubscribeAsync(CancellationToken ct = default) => throw NotConfigured();
}
