namespace CorpTransport.Api.Models;

public record StopDto(
    long Id, string Name, string? Description, int TypesMask, string ShapeType,
    double Lat, double Lon, double RadiusMeters, string? PolygonGeoJson,
    int RouteCount, List<string> Routes);

public record RouteStopDto(
    long Id, int Position, long StopId, string StopName, string? StopDescription,
    int TypesMask, double Lat, double Lon, string ShapeType, double RadiusMeters, string? PolygonGeoJson);

public record ScheduleStopDto(
    int Position, long StopId, string StopName, int TimeMinutes, int DayOffset,
    bool IsMandatory, double Lat, double Lon);

public record ScheduleDto(
    long Id, long RouteId, string Type, long? SchemeId, string? SchemeName,
    string? ObjectId, string? ObjectName, int? RelativePeriodMinutes,
    List<ScheduleStopDto> Stops, bool IsValid, List<string> Errors);

public record RouteObjectDto(string ObjectId, bool IsGroup, string Name);

public record RouteListItemDto(
    long Id, long DepotId, string Number, string Name, string? Description, int TransportType,
    bool IsEnabled, bool IsRing, bool AutoAssign, int StopsCount, int SchedulesCount,
    int BoundObjectsCount, DateTime CreatedAtUtc, DateTime UpdatedAtUtc);

public record RouteDetailsDto(
    long Id, long DepotId, string Number, string Name, string? Description, int TransportType,
    bool IsEnabled, bool IsRing, bool AutoAssign, bool IsDeleted, DateTime CreatedAtUtc, DateTime UpdatedAtUtc,
    List<RouteStopDto> Stops, List<ScheduleDto> Schedules, List<RouteObjectDto> Objects);

public record TripStopDto(
    long Id, int Position, long StopId, string StopName, DateTime? PlannedUtc,
    DateTime? ActualEntryUtc, DateTime? ActualExitUtc, double? DeviationMinutes,
    string Status, bool IsFirst, bool IsLast, double Lat, double Lon);

public record TripEventDto(
    long Id, int Tp, long? StopId, string? StopName, DateTime TimestampUtc, string? Message, string? ObjectId);

public record TripDto(
    long Id, long RouteId, string RouteNumber, string RouteName, int TransportType,
    long? ScheduleId, long? ReleaseId, string? ObjectId, string? ObjectName, DateOnly Date,
    DateTime PlannedStartUtc, DateTime PlannedEndUtc, DateTime ActivationAtUtc,
    int Status, string? Result, bool IsPart, DateTime? StartedAtUtc, DateTime? CompletedAtUtc,
    DateTime? CancelledAtUtc, int StopsCount, int VisitedCount, double? DeviationMinutes,
    bool Overlapping, bool IsRelative);

public record TripDetailsDto(TripDto Trip, List<TripStopDto> Stops, List<TripEventDto> Events);

public record ReleaseDto(
    long Id, long DepotId, string Number, int TransportType, string RouteNumber, long? SchemeId,
    string? SchemeName, string? ObjectId, string? ObjectName, List<ScheduleDto> Schedules);

public record ComplexRouteDto(
    string Number, int TransportType, List<long> RouteIds, List<string> RouteNames,
    int ReleasesCount, int SchedulesCount, int ObjectsCount);

public record PermissionDto(
    long Id, long DepotId, long AccountId, string AccountName, string Login, string Role,
    bool DepotAdmin, bool Schemes, bool StopsCreate, bool StopsEdit, bool StopsDelete,
    bool RoutesView, bool RoutesEdit, bool ObjectsBind, bool Trips, bool Tracking,
    long? RouteGroupId, string? RouteGroupName);

public record AccountDto(
    long Id, string Login, string Name, string Role, long? ParentId, long? DepotId,
    string? DepotName, bool IsDepotActive, bool IsActive, List<PermissionDto> Permissions);

public record SchemeDto(
    long Id, long DepotId, string Name, int InactiveDaysMask, string? SeasonStart, string? SeasonEnd,
    string ExcludedDates, DateTime CreatedAtUtc, int SchedulesCount);

public record ApiKeyDto(
    long Id, string Description, string Prefix, string Permissions, DateTime CreatedAtUtc,
    DateTime? LastUsedAtUtc, int RequestCount, bool IsValid);

public record LocatorLinkDto(
    long Id, long DepotId, string Title, long? RouteGroupId, string? RouteGroupName, string Token,
    DateTime? LastUsedAtUtc, int Visits, DateTime CreatedAtUtc);

public record ServerNotificationDto(
    long Id, long DepotId, string Name, string Url, string Method, int EventTypesMask,
    bool IsActive, DateTime CreatedAtUtc, DateTime? LastTriggeredAtUtc);

public record NotificationDto(
    long Id, long DepotId, long? TripId, string Type, string Title, string Message,
    bool IsRead, DateTime CreatedAtUtc);

public record TelemetryObjectDto(
    string Id, string Name, string? GroupId, string? GroupName, double? LastLat, double? LastLon,
    double? LastSpeed, DateTime? LastSeenAtUtc);

public record TelemetryGroupDto(string Id, string Name);

public record PagedResult<T>(List<T> Items, int Total, int Page, int PageSize);

public record UserSettingsDto(
    long AccountId, string Language, string DateFormat, bool Tooltips, bool DeveloperMode,
    int DeviationMinutes, int StaleMinutes, int NotificationTypesMask, bool InAppNotifications,
    int CompletionThresholdPercent, long? SelectedDepotId);

public record DepotAccessDto(
    long Id, string Name, string Timezone, string DstMode, bool Online20Enabled,
    string ActivationType, int ActivationOffsetMinutes, bool IsDepotActive,
    bool IsAdmin, bool DepotAdmin, bool Schemes, bool StopsCreate, bool StopsEdit, bool StopsDelete,
    bool RoutesView, bool RoutesEdit, bool ObjectsBind, bool Trips, bool Tracking, long? RouteGroupId);

public record MeDto(
    long Id, string Login, string Name, string Role, long? DepotId, string? DepotName,
    bool IsServiceAdmin, bool IsDepotActive, List<DepotAccessDto> Depots, UserSettingsDto Settings,
    int UnreadNotifications);

public record LoginResponse(string AccessToken, string RefreshToken, MeDto User);

public record LiveTripDto(
    TripDto Trip, string TrackingStatus, long? NextStopId, string? NextStopName, bool IsStale,
    double? LastLat, double? LastLon, double? LastSpeed, DateTime? LastSeenAtUtc);

public record TrackingSummaryDto(int All, int Late, int Ahead, int NoShow, int NoObject, int Ok);

public record ReportRowDto(
    string Key, string Label, int Trips, int Completed, int Ok, int Part, int Missed, int Early,
    int Cancelled, int Active, int Planned, double? AvgDeviationMinutes);

public record ReportTotalsDto(
    int Trips, int Completed, int Ok, int Part, int Missed, int Early, int Cancelled,
    int Active, int Planned, double? AvgDeviationMinutes, double CompletedPercent);
