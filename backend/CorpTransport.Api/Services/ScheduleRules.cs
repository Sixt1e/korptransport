using CorpTransport.Api.Models;

namespace CorpTransport.Api.Services;

public record ScheduleStopInput(long StopId, int TimeMinutes, int DayOffset, bool IsMandatory = false);

public static class ScheduleRules
{
    public const int MaxSchedulesPerRoute = 1000;

    public static (bool Ok, List<string> Errors) ValidateTimeRows(
        IReadOnlyList<ScheduleStopInput> rows, int routeStopCount, bool isRelative)
    {
        var errors = new List<string>();
        if (rows.Count == 0)
        {
            errors.Add("Расписание не содержит остановок");
            return (false, errors);
        }

        if (isRelative)
        {
            if (rows.Count < 2) errors.Add("Относительное расписание должно содержать минимум две остановки");
            return (errors.Count == 0, errors);
        }

        if (rows[0].TimeMinutes < 0) errors.Add("Не указано время начальной остановки");
        if (rows[^1].TimeMinutes < 0) errors.Add("Не указано время конечной остановки");

        var previous = int.MinValue;
        for (int i = 0; i < rows.Count; i++)
        {
            if (rows[i].TimeMinutes < 0) continue;
            var abs = rows[i].TimeMinutes + rows[i].DayOffset * 1440;
            if (abs <= previous)
                errors.Add($"Время остановки №{i + 1} должно быть больше предыдущего");
            previous = abs;
        }

        if (rows.Count > 1)
        {
            var first = rows[0].TimeMinutes + rows[0].DayOffset * 1440;
            var last = rows[^1].TimeMinutes + rows[^1].DayOffset * 1440;
            if (last - first > 48 * 60) errors.Add("Длительность рейса не может превышать 48 часов");
        }
        return (errors.Count == 0, errors);
    }

    public static List<string> ValidateNewSchedule(
        Schedule schedule, Route route, Depot depot, IReadOnlyList<ScheduleStopInput> rows,
        IReadOnlyList<Schedule> sameRouteSchedules, bool ignoreSelf = false)
    {
        var errors = new List<string>();
        var isRelative = schedule.Type == "relative";
        var (ok, timeErrors) = ValidateTimeRows(rows, route.Stops.Count, isRelative);
        errors.AddRange(timeErrors);

        var others = sameRouteSchedules.Where(s => !ignoreSelf || s.Id != schedule.Id).ToList();
        if (others.Count >= MaxSchedulesPerRoute)
            errors.Add($"На маршруте уже {others.Count} расписаний (максимум {MaxSchedulesPerRoute})");

        if (isRelative)
        {
            if (!depot.Online20Enabled) errors.Add("Относительные расписания доступны только с включённым Online 2.0");
            if (route.IsRing) errors.Add("Относительное расписание недоступно для кольцевых маршрутов");
            if (schedule.RelativePeriodMinutes is not > 0 or > 1440)
                errors.Add("Период действия относительного расписания должен быть от 1 до 1440 минут");
            if (others.Any(s => s.Type == "relative" && s.Id != schedule.Id))
                errors.Add("На маршруте уже есть относительное расписание");
        }
        else
        {
            var start = rows.Count > 0 ? rows[0].TimeMinutes + rows[0].DayOffset * 1440 : -1;
            if (start >= 0)
            {
                foreach (var other in others.Where(s => s.Type == "time"))
                {
                    if (!ignoreSelf && other.SchemeId != schedule.SchemeId) continue;
                    var otherStart = other.Stops.Count == 0 ? -1 : other.Stops.Min(s => s.TimeMinutes + s.DayOffset * 1440);
                    if (ignoreSelf && other.SchemeId != schedule.SchemeId) continue;
                    if (otherStart == start)
                    {
                        errors.Add("Время начала рейса должно быть уникальным в рамках схемы действия");
                        break;
                    }
                }
            }
        }
        return errors;
    }

    public static List<ScheduleStopInput> EstimateTimes(
        IReadOnlyList<long> stopIds, IReadOnlyDictionary<long, Stop> stops, int startMinutes)
    {
        var result = new List<ScheduleStopInput>();
        var current = startMinutes;
        for (int i = 0; i < stopIds.Count; i++)
        {
            if (i > 0 && stops.TryGetValue(stopIds[i - 1], out var a) && stops.TryGetValue(stopIds[i], out var b))
            {
                var meters = GeoTools.DistanceMeters(a.Lat, a.Lon, b.Lat, b.Lon);
                var minutes = (int)Math.Ceiling(meters / (20_000.0 / 60.0));
                current += Math.Max(1, minutes);
            }
            result.Add(new ScheduleStopInput(stopIds[i], current % 1440, current / 1440, i == 0 || i == stopIds.Count - 1));
            if (i == 0) current = startMinutes;
        }
        return result;
    }
}
