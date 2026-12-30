using System.Text.Json;
using CorpTransport.Api.Models;

namespace CorpTransport.Api.Services;

public static class TransportTypes
{
    public static readonly string[] Names = { "Без типа", "Автобус", "Троллейбус", "Трамвай", "Маршрутное такси" };

    public static int Bit(int type) => type switch
    {
        1 => 1,
        2 => 2,
        3 => 4,
        4 => 8,
        _ => 0
    };

    public static List<int> FromMask(int mask)
    {
        var list = new List<int>();
        if ((mask & 1) != 0) list.Add(1);
        if ((mask & 2) != 0) list.Add(2);
        if ((mask & 4) != 0) list.Add(3);
        if ((mask & 8) != 0) list.Add(4);
        return list;
    }

    public static bool Supports(int typesMask, int transportType)
        => typesMask == 0 || (typesMask & Bit(transportType)) != 0;

    public static string Name(int type) => type is >= 0 and < 5 ? Names[type] : "Без типа";
}

public static class TimeUtil
{
    private static readonly Dictionary<string, string> WindowsIds = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Europe/Moscow"] = "Russian Standard Time",
        ["Europe/London"] = "GMT Standard Time",
        ["Europe/Berlin"] = "W. Europe Standard Time",
        ["Europe/Paris"] = "Romance Standard Time",
        ["Europe/Kyiv"] = "FLE Standard Time",
        ["Europe/Kiev"] = "FLE Standard Time",
        ["Asia/Yekaterinburg"] = "Ekaterinburg Standard Time",
        ["Asia/Novosibirsk"] = "N. Central Asia Standard Time",
        ["Asia/Vladivostok"] = "Vladivostok Standard Time",
        ["America/New_York"] = "Eastern Standard Time",
        ["America/Chicago"] = "Central Standard Time",
        ["America/Denver"] = "Mountain Standard Time",
        ["America/Los_Angeles"] = "Pacific Standard Time",
        ["UTC"] = "UTC"
    };

    public static TimeZoneInfo Zone(string? id)
    {
        if (string.IsNullOrWhiteSpace(id)) return TimeZoneInfo.Utc;
        try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
        catch
        {
            if (WindowsIds.TryGetValue(id, out var winId))
            {
                try { return TimeZoneInfo.FindSystemTimeZoneById(winId); } catch { }
            }
            return TimeZoneInfo.Utc;
        }
    }

    public static DateTime ToUtc(Depot depot, DateOnly date, int minutes, int dayOffset = 0)
    {
        var local = date.ToDateTime(TimeOnly.MinValue).AddMinutes(minutes).AddDays(dayOffset);
        local = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        return TimeZoneInfo.ConvertTimeToUtc(local, Zone(depot.Timezone));
    }

    public static DateTime ToUtc(string timezone, DateOnly date, int minutes, int dayOffset = 0)
    {
        var local = date.ToDateTime(TimeOnly.MinValue).AddMinutes(minutes).AddDays(dayOffset);
        local = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        return TimeZoneInfo.ConvertTimeToUtc(local, Zone(timezone));
    }

    public static DateOnly LocalDate(Depot depot, DateTime utc)
        => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone(depot.Timezone)));

    public static DateTime Local(Depot depot, DateTime utc)
        => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone(depot.Timezone));

    public static DateTime Local(DateTime utc, string? timezone)
        => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone(timezone));

    public static string Format(DateTime? utc, string? timezone, string format = "HH:mm")
        => utc is null ? "" : Local(utc.Value, timezone).ToString(format);

    public static int AbsoluteMinutes(int minutes, int dayOffset) => minutes + dayOffset * 1440;
}

public static class GeoTools
{
    private const double EarthRadius = 6371000.0;

    public static double DistanceMeters(double lat1, double lon1, double lat2, double lon2)
    {
        var dLat = ToRad(lat2 - lat1);
        var dLon = ToRad(lon2 - lon1);
        var a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                Math.Cos(ToRad(lat1)) * Math.Cos(ToRad(lat2)) *
                Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return EarthRadius * 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
    }

    private static double ToRad(double deg) => deg * Math.PI / 180.0;

    public static double Bearing(double lat1, double lon1, double lat2, double lon2)
    {
        var dLon = ToRad(lon2 - lon1);
        var y = Math.Sin(dLon) * Math.Cos(ToRad(lat2));
        var x = Math.Cos(ToRad(lat1)) * Math.Sin(ToRad(lat2)) -
                Math.Sin(ToRad(lat1)) * Math.Cos(ToRad(lat2)) * Math.Cos(dLon);
        var brng = Math.Atan2(y, x) * 180.0 / Math.PI;
        return (brng + 360) % 360;
    }

    public static (double Lat, double Lon) Interpolate(double lat1, double lon1, double lat2, double lon2, double t)
    {
        t = Math.Clamp(t, 0, 1);
        return (lat1 + (lat2 - lat1) * t, lon1 + (lon2 - lon1) * t);
    }

    public static (double Lat, double Lon) Destination(double lat, double lon, double bearingDegrees, double distanceMeters)
    {
        var brng = ToRad(bearingDegrees);
        var lat1 = ToRad(lat);
        var lon1 = ToRad(lon);
        var angular = distanceMeters / EarthRadius;
        var lat2 = Math.Asin(Math.Sin(lat1) * Math.Cos(angular) + Math.Cos(lat1) * Math.Sin(angular) * Math.Cos(brng));
        var lon2 = lon1 + Math.Atan2(Math.Sin(brng) * Math.Sin(angular) * Math.Cos(lat1),
            Math.Cos(angular) - Math.Sin(lat1) * Math.Sin(lat2));
        return (lat2 * 180 / Math.PI, lon2 * 180 / Math.PI);
    }

    public static bool Contains(Stop stop, double lat, double lon)
    {
        if (string.Equals(stop.ShapeType, "polygon", StringComparison.OrdinalIgnoreCase) &&
            !string.IsNullOrWhiteSpace(stop.PolygonGeoJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(stop.PolygonGeoJson);
                var root = doc.RootElement;
                JsonElement coords;
                if (root.ValueKind == JsonValueKind.Object && root.TryGetProperty("coordinates", out var c))
                    coords = c;
                else if (root.ValueKind == JsonValueKind.Array)
                    coords = root;
                else return false;
                if (coords.ValueKind != JsonValueKind.Array || coords.GetArrayLength() == 0) return false;
                var ring = coords[0];
                if (ring.ValueKind != JsonValueKind.Array) ring = coords;
                var points = new List<(double X, double Y)>();
                foreach (var p in ring.EnumerateArray())
                {
                    if (p.ValueKind == JsonValueKind.Array && p.GetArrayLength() >= 2)
                        points.Add((p[0].GetDouble(), p[1].GetDouble()));
                }
                return PointInPolygon(lon, lat, points);
            }
            catch
            {
                // fall through to circle check
            }
        }
        return DistanceMeters(stop.Lat, stop.Lon, lat, lon) <= Math.Max(stop.RadiusMeters, 1);
    }

    public static bool PointInPolygon(double x, double y, List<(double X, double Y)> polygon)
    {
        if (polygon.Count < 3) return false;
        var inside = false;
        for (int i = 0, j = polygon.Count - 1; i < polygon.Count; j = i++)
        {
            var xi = polygon[i].X; var yi = polygon[i].Y;
            var xj = polygon[j].X; var yj = polygon[j].Y;
            var intersect = ((yi > y) != (yj > y)) &&
                            (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    public static string CircleToKml(double lat, double lon, double radiusMeters, int segments = 32)
    {
        var coords = new List<string>();
        for (int i = 0; i <= segments; i++)
        {
            var angle = 2 * Math.PI * i / segments;
            var dLat = (radiusMeters / EarthRadius) * Math.Cos(angle) * 180 / Math.PI;
            var dLon = (radiusMeters / (EarthRadius * Math.Cos(ToRad(lat)))) * Math.Sin(angle) * 180 / Math.PI;
            coords.Add($"{lon + dLon:0.######},{lat + dLat:0.######},0");
        }
        return string.Join(" ", coords);
    }
}

public static class ActionSchemeExtensions
{
    public static bool IsActive(this ActionScheme? scheme, DateOnly date)
    {
        if (scheme is null) return true;
        var weekday = ((int)date.DayOfWeek + 6) % 7; // Monday = 0
        if ((scheme.InactiveDaysMask & (1 << weekday)) != 0) return false;

        if (!string.IsNullOrWhiteSpace(scheme.SeasonStart) && !string.IsNullOrWhiteSpace(scheme.SeasonEnd))
        {
            var md = date.ToString("MM-dd");
            var inSeason = string.CompareOrdinal(scheme.SeasonStart, scheme.SeasonEnd) <= 0
                ? string.CompareOrdinal(md, scheme.SeasonStart) >= 0 && string.CompareOrdinal(md, scheme.SeasonEnd) <= 0
                : string.CompareOrdinal(md, scheme.SeasonStart) >= 0 || string.CompareOrdinal(md, scheme.SeasonEnd) <= 0;
            if (!inSeason) return false;
        }

        if (!string.IsNullOrWhiteSpace(scheme.ExcludedDates))
        {
            var iso = date.ToString("yyyy-MM-dd");
            if (scheme.ExcludedDates.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Contains(iso)) return false;
        }
        return true;
    }
}

public static class JsonText
{
    public static string Serialize(object? value) => JsonSerializer.Serialize(value, new JsonSerializerOptions
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    });
}

public class ApiException(string message, int statusCode = 400) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
