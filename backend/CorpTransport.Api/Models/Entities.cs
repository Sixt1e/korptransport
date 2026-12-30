using System.ComponentModel.DataAnnotations;

namespace CorpTransport.Api.Models;

public enum TransportType
{
    None = 0,
    Bus = 1,
    Trolleybus = 2,
    Tram = 3,
    Minibus = 4
}

public enum TripStatus
{
    Planned = 0,
    Active = 1,
    Completed = 2,
    Cancelled = 3
}

public class Account
{
    public long Id { get; set; }
    [MaxLength(100)] public string Login { get; set; } = "";
    [MaxLength(200)] public string Name { get; set; } = "";
    [MaxLength(300)] public string PasswordHash { get; set; } = "";
    [MaxLength(40)] public string Role { get; set; } = "Dispatcher";
    public long? ParentId { get; set; }
    public Account? Parent { get; set; }
    public long? DepotId { get; set; }
    public Depot? Depot { get; set; }
    public bool IsDepotActive { get; set; } = true;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? RefreshTokenHash { get; set; }
    public DateTime? RefreshTokenExpiresAtUtc { get; set; }
    public UserSettings? Settings { get; set; }
    public List<DepotPermission> Permissions { get; set; } = new();
}

public class Depot
{
    public long Id { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "";
    [MaxLength(60)] public string Timezone { get; set; } = "Europe/Moscow";
    [MaxLength(30)] public string DstMode { get; set; } = "None";
    public bool Online20Enabled { get; set; } = true;
    [MaxLength(20)] public string ActivationType { get; set; } = "schedule";
    public int ActivationOffsetMinutes { get; set; } = 10;
    public DateTime? LastModeChangeAtUtc { get; set; }
    [MaxLength(200)] public string CompanyName { get; set; } = "";
    [MaxLength(300)] public string CompanyUrl { get; set; } = "";
    [MaxLength(60)] public string Phone { get; set; } = "";
    [MaxLength(120)] public string Email { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class DepotPermission
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    public long AccountId { get; set; }
    public bool DepotAdmin { get; set; }
    public bool Schemes { get; set; }
    public bool StopsCreate { get; set; }
    public bool StopsEdit { get; set; }
    public bool StopsDelete { get; set; }
    public bool RoutesView { get; set; }
    public bool RoutesEdit { get; set; }
    public bool ObjectsBind { get; set; }
    public bool Trips { get; set; }
    public bool Tracking { get; set; }
    public long? RouteGroupId { get; set; }
    public Account? Account { get; set; }
    public Depot? Depot { get; set; }
}

public class RouteGroup
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public List<RouteGroupRoute> Routes { get; set; } = new();
}

public class RouteGroupRoute
{
    public long RouteGroupId { get; set; }
    public long RouteId { get; set; }
    public RouteGroup? RouteGroup { get; set; }
    public Route? Route { get; set; }
}

public class Stop
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "";
    [MaxLength(1000)] public string? Description { get; set; }
    /// <summary>Bitmask of transport types supported by the stop (1 bus, 2 trolleybus, 4 tram, 8 minibus).</summary>
    public int TypesMask { get; set; }
    [MaxLength(20)] public string ShapeType { get; set; } = "circle";
    public double Lat { get; set; }
    public double Lon { get; set; }
    public double RadiusMeters { get; set; } = 30;
    public string? PolygonGeoJson { get; set; }
    public bool IsDeleted { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Route
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(20)] public string Number { get; set; } = "";
    [MaxLength(400)] public string Name { get; set; } = "";
    [MaxLength(1000)] public string? Description { get; set; }
    public int TransportType { get; set; }
    public bool IsEnabled { get; set; }
    public bool IsRing { get; set; }
    public bool AutoAssign { get; set; }
    public bool IsDeleted { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public List<RouteStop> Stops { get; set; } = new();
    public List<Schedule> Schedules { get; set; } = new();
    public List<RouteObject> BoundObjects { get; set; } = new();
    public List<RouteSegment> Segments { get; set; } = new();
}

public class RouteStop
{
    public long Id { get; set; }
    public long RouteId { get; set; }
    public long StopId { get; set; }
    public int Position { get; set; }
    public Route? Route { get; set; }
    public Stop? Stop { get; set; }
}

public class RouteSegment
{
    public long Id { get; set; }
    public long RouteId { get; set; }
    public int FromPos { get; set; }
    public int ToPos { get; set; }
    public string GeoJson { get; set; } = "";
    public Route? Route { get; set; }
}

public class RouteObject
{
    public long Id { get; set; }
    public long RouteId { get; set; }
    /// <summary>GlonassSoft object id or group id.</summary>
    [MaxLength(64)] public string ObjectId { get; set; } = "";
    public bool IsGroup { get; set; }
    public Route? Route { get; set; }
}

public class Schedule
{
    public long Id { get; set; }
    public long RouteId { get; set; }
    /// <summary>time | relative</summary>
    [MaxLength(20)] public string Type { get; set; } = "time";
    public long? SchemeId { get; set; }
    public ActionScheme? Scheme { get; set; }
    [MaxLength(64)] public string? ObjectId { get; set; }
    public int? RelativePeriodMinutes { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public Route? Route { get; set; }
    public List<ScheduleStop> Stops { get; set; } = new();
}

public class ScheduleStop
{
    public long Id { get; set; }
    public long ScheduleId { get; set; }
    public long StopId { get; set; }
    public int Position { get; set; }
    public int TimeMinutes { get; set; }
    public int DayOffset { get; set; }
    public bool IsMandatory { get; set; }
    public Schedule? Schedule { get; set; }
    public Stop? Stop { get; set; }
}

public class ActionScheme
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "";
    /// <summary>Bitmask of weekdays (Monday = bit 0) when the scheme is NOT active.</summary>
    public int InactiveDaysMask { get; set; }
    [MaxLength(10)] public string? SeasonStart { get; set; }
    [MaxLength(10)] public string? SeasonEnd { get; set; }
    public string ExcludedDates { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Release
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(20)] public string Number { get; set; } = "";
    public int TransportType { get; set; }
    [MaxLength(20)] public string RouteNumber { get; set; } = "";
    public long? SchemeId { get; set; }
    [MaxLength(64)] public string? ObjectId { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public List<ReleaseSchedule> Schedules { get; set; } = new();
}

public class ReleaseSchedule
{
    public long ReleaseId { get; set; }
    public long ScheduleId { get; set; }
    public Release? Release { get; set; }
    public Schedule? Schedule { get; set; }
}

public class Trip
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    public long RouteId { get; set; }
    public long? ScheduleId { get; set; }
    public long? ReleaseId { get; set; }
    [MaxLength(64)] public string? ObjectId { get; set; }
    public DateOnly Date { get; set; }
    public DateTime PlannedStartUtc { get; set; }
    public DateTime PlannedEndUtc { get; set; }
    public DateTime ActivationAtUtc { get; set; }
    public TripStatus Status { get; set; } = TripStatus.Planned;
    [MaxLength(20)] public string? Result { get; set; }
    public bool IsPart { get; set; }
    public bool IsRelative { get; set; }
    public DateTime? StartedAtUtc { get; set; }
    public DateTime? CompletedAtUtc { get; set; }
    public DateTime? CancelledAtUtc { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public Route? Route { get; set; }
    public Schedule? Schedule { get; set; }
    public List<TripStop> Stops { get; set; } = new();
    public List<TripEvent> Events { get; set; } = new();
}

public class TripStop
{
    public long Id { get; set; }
    public long TripId { get; set; }
    public long StopId { get; set; }
    public int Position { get; set; }
    public DateTime? PlannedUtc { get; set; }
    public DateTime? ActualEntryUtc { get; set; }
    public DateTime? ActualExitUtc { get; set; }
    public double? DeviationMinutes { get; set; }
    [MaxLength(20)] public string Status { get; set; } = "pending";
    public bool IsFirst { get; set; }
    public bool IsLast { get; set; }
    public Trip? Trip { get; set; }
    public Stop? Stop { get; set; }
}

public class TripEvent
{
    public long Id { get; set; }
    public long TripId { get; set; }
    public int Tp { get; set; }
    public long? StopId { get; set; }
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
    [MaxLength(500)] public string? Message { get; set; }
    [MaxLength(64)] public string? ObjectId { get; set; }
    public Trip? Trip { get; set; }
    public Stop? Stop { get; set; }
}

public class Notification
{
    public long Id { get; set; }
    public long? AccountId { get; set; }
    public long DepotId { get; set; }
    public long? TripId { get; set; }
    [MaxLength(40)] public string Type { get; set; } = "";
    [MaxLength(300)] public string Title { get; set; } = "";
    [MaxLength(1000)] public string Message { get; set; } = "";
    public bool IsRead { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class ServerNotification
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "NimBus notifications";
    [MaxLength(1000)] public string Url { get; set; } = "";
    [MaxLength(10)] public string Method { get; set; } = "POST";
    public int EventTypesMask { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? LastTriggeredAtUtc { get; set; }
}

public class LocatorLink
{
    public long Id { get; set; }
    public long DepotId { get; set; }
    [MaxLength(200)] public string Title { get; set; } = "";
    public long? RouteGroupId { get; set; }
    [MaxLength(80)] public string Token { get; set; } = "";
    public DateTime? LastUsedAtUtc { get; set; }
    public int Visits { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class ApiKey
{
    public long Id { get; set; }
    public long AccountId { get; set; }
    [MaxLength(300)] public string Description { get; set; } = "";
    [MaxLength(200)] public string KeyHash { get; set; } = "";
    [MaxLength(20)] public string Prefix { get; set; } = "";
    [MaxLength(500)] public string Permissions { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? LastUsedAtUtc { get; set; }
    public int RequestCount { get; set; }
}

public class UserSettings
{
    public long Id { get; set; }
    public long AccountId { get; set; }
    [MaxLength(10)] public string Language { get; set; } = "ru";
    [MaxLength(30)] public string DateFormat { get; set; } = "dd.MM.yyyy";
    public bool Tooltips { get; set; } = true;
    public bool DeveloperMode { get; set; }
    public int DeviationMinutes { get; set; } = 5;
    public int StaleMinutes { get; set; } = 10;
    public int NotificationTypesMask { get; set; } = 1 | 32 | 128 | 256 | 2048;
    public bool InAppNotifications { get; set; } = true;
    public int CompletionThresholdPercent { get; set; } = 20;
    public long? SelectedDepotId { get; set; }
    public Account? Account { get; set; }
}

public class AuditLog
{
    public long Id { get; set; }
    public long? AccountId { get; set; }
    [MaxLength(60)] public string Action { get; set; } = "";
    [MaxLength(60)] public string EntityType { get; set; } = "";
    public long? EntityId { get; set; }
    [MaxLength(2000)] public string? Details { get; set; }
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
}

public class TelemetryObject
{
    [MaxLength(64)] public string Id { get; set; } = "";
    [MaxLength(200)] public string Name { get; set; } = "";
    [MaxLength(64)] public string? GroupId { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public double? LastLat { get; set; }
    public double? LastLon { get; set; }
    public double? LastSpeed { get; set; }
    public DateTime? LastSeenAtUtc { get; set; }
}

public class TelemetryGroup
{
    [MaxLength(64)] public string Id { get; set; } = "";
    [MaxLength(200)] public string Name { get; set; } = "";
}

public class TelemetryMessage
{
    public long Id { get; set; }
    [MaxLength(64)] public string ObjectId { get; set; } = "";
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
    public double Lat { get; set; }
    public double Lon { get; set; }
    public double Speed { get; set; }
    public double Course { get; set; }
    public long? TripId { get; set; }
}

public class ImportJob
{
    public long Id { get; set; }
    [MaxLength(40)] public string Kind { get; set; } = "";
    [MaxLength(40)] public string Status { get; set; } = "completed";
    public int CreatedCount { get; set; }
    public int UpdatedCount { get; set; }
    public int SkippedCount { get; set; }
    public string Warnings { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}
