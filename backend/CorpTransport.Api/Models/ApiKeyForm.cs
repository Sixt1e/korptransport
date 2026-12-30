namespace CorpTransport.Api.Models;

public record ApiKeyCreateRequest(string Description, string[]? Permissions);
public record UserSettingsUpdateRequest(
    string? Language, string? DateFormat, bool? Tooltips, bool? DeveloperMode,
    int? DeviationMinutes, int? StaleMinutes, int? NotificationTypesMask,
    bool? InAppNotifications, int? CompletionThresholdPercent, long? SelectedDepotId);
