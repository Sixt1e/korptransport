using CorpTransport.Api.Models;

namespace CorpTransport.Api.Services;

public static class DtoMappers
{
    public static ScheduleDto ToScheduleDto(
        Schedule s, string? schemeName, string? objectName,
        IReadOnlyDictionary<long, Stop> stops, bool includeValidity = true)
    {
        var rows = s.Stops.OrderBy(x => x.Position).ToList();
        var stopDtos = rows.Select(r =>
        {
            stops.TryGetValue(r.StopId, out var stop);
            return new ScheduleStopDto(r.Position, r.StopId, stop?.Name ?? "?", r.TimeMinutes, r.DayOffset,
                r.IsMandatory, stop?.Lat ?? 0, stop?.Lon ?? 0);
        }).ToList();

        var errors = new List<string>();
        if (includeValidity)
        {
            if (s.Type == "relative")
            {
                if (rows.Count < 2) errors.Add("Требуется минимум две остановки");
                if (s.RelativePeriodMinutes is not > 0 or > 1440) errors.Add("Период действия должен быть 1–1440 минут");
            }
            else
            {
                var (ok, errs) = ScheduleRules.ValidateTimeRows(
                    rows.Select(r => new ScheduleStopInput(r.StopId, r.TimeMinutes, r.DayOffset, r.IsMandatory)).ToList(),
                    rows.Count, false);
                errors.AddRange(errs);
            }
        }
        return new ScheduleDto(s.Id, s.RouteId, s.Type, s.SchemeId, schemeName, s.ObjectId, objectName,
            s.RelativePeriodMinutes, stopDtos, errors.Count == 0, errors);
    }

    public static string ScheduleTime(int minutes, int dayOffset)
    {
        var m = ((minutes % 1440) + 1440) % 1440;
        var text = $"{m / 60:00}:{m % 60:00}";
        return dayOffset > 0 ? text + (dayOffset > 1 ? $"+{dayOffset}" : "+1") : text;
    }
}
