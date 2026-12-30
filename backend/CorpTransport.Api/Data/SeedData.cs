using CorpTransport.Api.Auth;
using CorpTransport.Api.Models;
using CorpTransport.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Data;

public static class SeedData
{
    public static async Task SeedAsync(IServiceProvider services)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var log = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("SeedData");

        await db.Database.EnsureCreatedAsync();
        if (await db.Accounts.AnyAsync())
        {
            log.LogInformation("Демо-данные уже загружены");
            return;
        }

        log.LogInformation("Заполнение демо-данными...");

        var depot = new Depot
        {
            Name = "СПб Пассажиртранс",
            Timezone = "Europe/Moscow",
            DstMode = "Europe",
            Online20Enabled = true,
            ActivationType = "schedule",
            ActivationOffsetMinutes = 10,
            CompanyName = "СПб Пассажиртранс",
            CompanyUrl = "https://transport.example.ru",
            Phone = "+7 (812) 000-00-00",
            Email = "dispatch@transport.example.ru",
            LastModeChangeAtUtc = DateTime.UtcNow.AddMinutes(-5)
        };
        db.Depots.Add(depot);
        await db.SaveChangesAsync();

        var admin = new Account
        {
            Login = "admin", Name = "Администратор сервиса", Role = "ServiceAdmin",
            PasswordHash = PasswordHasher.Hash("admin123"), IsDepotActive = true
        };
        db.Accounts.Add(admin);
        await db.SaveChangesAsync();

        var owner = new Account
        {
            Login = "spb", Name = "СПб Пассажиртранс", Role = "ChiefDispatcher",
            ParentId = admin.Id, DepotId = depot.Id, IsDepotActive = true,
            PasswordHash = PasswordHasher.Hash("spb123")
        };
        db.Accounts.Add(owner);
        await db.SaveChangesAsync();
        var dispatcher = new Account
        {
            Login = "dispatcher", Name = "Иванова Мария", Role = "Dispatcher",
            ParentId = owner.Id, DepotId = depot.Id, IsDepotActive = true,
            PasswordHash = PasswordHasher.Hash("dispatcher123")
        };
        db.Accounts.Add(dispatcher);
        await db.SaveChangesAsync();

        db.DepotPermissions.AddRange(
            new DepotPermission
            {
                DepotId = depot.Id, AccountId = owner.Id, DepotAdmin = true, Schemes = true,
                StopsCreate = true, StopsEdit = true, StopsDelete = true,
                RoutesView = true, RoutesEdit = true, ObjectsBind = true, Trips = true, Tracking = true
            },
            new DepotPermission
            {
                DepotId = depot.Id, AccountId = dispatcher.Id, DepotAdmin = false, Schemes = false,
                StopsCreate = true, StopsEdit = true, StopsDelete = false,
                RoutesView = true, RoutesEdit = false, ObjectsBind = false, Trips = true, Tracking = true
            });

        db.UserSettings.AddRange(
            new UserSettings { AccountId = admin.Id, SelectedDepotId = depot.Id },
            new UserSettings { AccountId = owner.Id, SelectedDepotId = depot.Id },
            new UserSettings { AccountId = dispatcher.Id, SelectedDepotId = depot.Id, DeviationMinutes = 5 });

        // ---------- Telemetry groups and objects (GlonassSoft adapter demo) ----------
        var groups = new[]
        {
            new TelemetryGroup { Id = "grp-bus", Name = "Автобусы" },
            new TelemetryGroup { Id = "grp-trolley", Name = "Троллейбусы" },
            new TelemetryGroup { Id = "grp-tram", Name = "Трамваи" },
            new TelemetryGroup { Id = "grp-minibus", Name = "Маршрутные такси" }
        };
        db.TelemetryGroups.AddRange(groups);

        var objects = new[]
        {
            new TelemetryObject { Id = "obj-01", Name = "Автобус А001", GroupId = "grp-bus", IsActive = true },
            new TelemetryObject { Id = "obj-02", Name = "Автобус А002", GroupId = "grp-bus", IsActive = true },
            new TelemetryObject { Id = "obj-03", Name = "Троллейбус Т101", GroupId = "grp-trolley", IsActive = true },
            new TelemetryObject { Id = "obj-04", Name = "Трамвай ТР201", GroupId = "grp-tram", IsActive = true },
            new TelemetryObject { Id = "obj-05", Name = "Автобус А005", GroupId = "grp-bus", IsActive = true },
            new TelemetryObject { Id = "obj-06", Name = "Маршрутка М301", GroupId = "grp-minibus", IsActive = true }
        };
        db.TelemetryObjects.AddRange(objects);
        await db.SaveChangesAsync();

        // ---------- Stops ----------
        var stops = new List<Stop>
        {
            new() { DepotId = depot.Id, Name = "Площадь Восстания", Description = "Невский пр., 85", TypesMask = 15, Lat = 59.9311, Lon = 30.3609, RadiusMeters = 35 },
            new() { DepotId = depot.Id, Name = "Лиговский проспект", Description = "Лиговский пр., 30", TypesMask = 11, Lat = 59.9299, Lon = 30.3551, RadiusMeters = 30 },
            new() { DepotId = depot.Id, Name = "Московский вокзал", Description = "Площадь Восстания, 2", TypesMask = 15, Lat = 59.9290, Lon = 30.3621, RadiusMeters = 40 },
            new() { DepotId = depot.Id, Name = "Гостиный двор", Description = "Невский пр., 35", TypesMask = 11, Lat = 59.9343, Lon = 30.3325, RadiusMeters = 35 },
            new() { DepotId = depot.Id, Name = "Невский проспект, 28", Description = "Невский пр., 28", TypesMask = 3, Lat = 59.9350, Lon = 30.3250, RadiusMeters = 30 },
            new() { DepotId = depot.Id, Name = "Канал Грибоедова", Description = "Невский пр., 30", TypesMask = 9, Lat = 59.9347, Lon = 30.3288, RadiusMeters = 30 },
            new() { DepotId = depot.Id, Name = "Сенная площадь", Description = "Сенная пл., 1", TypesMask = 15, Lat = 59.9270, Lon = 30.3182, RadiusMeters = 40 },
            new() { DepotId = depot.Id, Name = "Технологический институт", Description = "Московский пр., 45", TypesMask = 5, Lat = 59.9165, Lon = 30.3180, RadiusMeters = 40 },
            new() { DepotId = depot.Id, Name = "Площадь Искусств", Description = "Инженерная ул., 5", TypesMask = 9, Lat = 59.9370, Lon = 30.3300, RadiusMeters = 30 },
            new() { DepotId = depot.Id, Name = "Маяковская", Description = "Невский пр., 63", TypesMask = 11, Lat = 59.9315, Lon = 30.3495, RadiusMeters = 30 },
            new() { DepotId = depot.Id, Name = "Обводный канал", Description = "Лиговский пр., 150", TypesMask = 5, Lat = 59.9150, Lon = 30.3500, RadiusMeters = 35 }
        };
        db.Stops.AddRange(stops);
        await db.SaveChangesAsync();

        Stop S(string name) => stops.First(x => x.Name == name);

        // ---------- Action schemes ----------
        var schemeWeekdays = new ActionScheme
        {
            DepotId = depot.Id, Name = "Будни", InactiveDaysMask = 32 | 64,
            ExcludedDates = ""
        };
        var schemeWeekends = new ActionScheme
        {
            DepotId = depot.Id, Name = "Выходные", InactiveDaysMask = 1 | 2 | 4 | 8 | 16,
            ExcludedDates = ""
        };
        var schemeSummer = new ActionScheme
        {
            DepotId = depot.Id, Name = "Летний период", InactiveDaysMask = 0,
            SeasonStart = "06-01", SeasonEnd = "08-31", ExcludedDates = ""
        };
        db.ActionSchemes.AddRange(schemeWeekdays, schemeWeekends, schemeSummer);
        await db.SaveChangesAsync();

        // ---------- Routes ----------
        Route CreateRoute(string number, string description, int type, bool ring, bool autoAssign, long[] stopIds, ActionScheme? scheme, params (string ObjectId, bool IsGroup)[] bindings)
        {
            var route = new Route
            {
                DepotId = depot.Id, Number = number, Description = description, TransportType = type,
                IsEnabled = true, IsRing = ring, AutoAssign = autoAssign,
                Name = $"{stops.First(s => s.Id == stopIds[0]).Name} — {stops.First(s => s.Id == stopIds[^1]).Name}"
            };
            for (int i = 0; i < stopIds.Length; i++)
                route.Stops.Add(new RouteStop { StopId = stopIds[i], Position = i });
            route.BoundObjects = bindings.Select(x => new RouteObject { ObjectId = x.ObjectId, IsGroup = x.IsGroup }).ToList();
            db.Routes.Add(route);
            return route;
        }

        var route24a = CreateRoute("24", "Центр — Технологический институт", 1, false, true,
            new[] { S("Площадь Восстания").Id, S("Лиговский проспект").Id, S("Гостиный двор").Id, S("Невский проспект, 28").Id, S("Канал Грибоедова").Id, S("Сенная площадь").Id, S("Технологический институт").Id },
            schemeWeekdays,
            ("obj-01", false), ("obj-02", false));
        var route24b = CreateRoute("24", "Технологический институт — Центр", 1, false, true,
            new[] { S("Технологический институт").Id, S("Сенная площадь").Id, S("Канал Грибоедова").Id, S("Невский проспект, 28").Id, S("Гостиный двор").Id, S("Лиговский проспект").Id, S("Площадь Восстания").Id },
            schemeWeekdays,
            ("obj-01", false), ("obj-02", false));
        var route7 = CreateRoute("7", "Вокзал — Сенная площадь", 1, false, true,
            new[] { S("Площадь Восстания").Id, S("Московский вокзал").Id, S("Маяковская").Id, S("Гостиный двор").Id, S("Канал Грибоедова").Id, S("Сенная площадь").Id },
            null, ("obj-05", false));
        var route10 = CreateRoute("10", "Трамвайная линия центра", 3, false, true,
            new[] { S("Площадь Восстания").Id, S("Московский вокзал").Id, S("Сенная площадь").Id, S("Обводный канал").Id, S("Технологический институт").Id },
            null, ("obj-04", false));
        var route3 = CreateRoute("3", "Троллейбусный маршрут", 2, false, true,
            new[] { S("Сенная площадь").Id, S("Невский проспект, 28").Id, S("Гостиный двор").Id, S("Лиговский проспект").Id, S("Площадь Восстания").Id },
            schemeWeekdays, ("obj-03", false));
        var route5 = CreateRoute("5", "Маршрутное такси", 4, false, true,
            new[] { S("Сенная площадь").Id, S("Гостиный двор").Id, S("Площадь Искусств").Id, S("Невский проспект, 28").Id, S("Площадь Восстания").Id },
            null, ("grp-minibus", true));
        await db.SaveChangesAsync();

        // ---------- Schedules: 06:00 .. 23:00 each 30 minutes ----------
        void CreateSchedules(Route route, ActionScheme? scheme)
        {
            var ordered = route.Stops.OrderBy(x => x.Position).Select(x => stops.First(s => s.Id == x.StopId)).ToList();
            for (int start = 6 * 60; start <= 23 * 60; start += 30)
            {
                var schedule = new Schedule
                {
                    RouteId = route.Id, Type = "time", SchemeId = scheme?.Id, ObjectId = null
                };
                int current = start;
                for (int i = 0; i < ordered.Count; i++)
                {
                    if (i > 0)
                    {
                        var meters = GeoTools.DistanceMeters(ordered[i - 1].Lat, ordered[i - 1].Lon, ordered[i].Lat, ordered[i].Lon);
                        current += Math.Max(1, (int)Math.Ceiling(meters / (20_000.0 / 60.0)));
                    }
                    schedule.Stops.Add(new ScheduleStop
                    {
                        StopId = ordered[i].Id, Position = i,
                        TimeMinutes = current % 1440, DayOffset = current / 1440,
                        IsMandatory = i == 0 || i == ordered.Count - 1
                    });
                }
                db.Schedules.Add(schedule);
            }
        }

        CreateSchedules(route24a, schemeWeekdays);
        CreateSchedules(route24b, schemeWeekdays);
        CreateSchedules(route7, null);
        CreateSchedules(route10, null);
        CreateSchedules(route3, schemeWeekdays);
        CreateSchedules(route5, null);
        await db.SaveChangesAsync();

        // ---------- Route groups ----------
        var groupCenter = new RouteGroup { DepotId = depot.Id, Name = "Центр" };
        db.RouteGroups.Add(groupCenter);
        await db.SaveChangesAsync();
        foreach (var route in new[] { route24a, route24b, route7, route3 })
            db.RouteGroupRoutes.Add(new RouteGroupRoute { RouteGroupId = groupCenter.Id, RouteId = route.Id });
        var groupTram = new RouteGroup { DepotId = depot.Id, Name = "Трамвайные" };
        db.RouteGroups.Add(groupTram);
        await db.SaveChangesAsync();
        db.RouteGroupRoutes.Add(new RouteGroupRoute { RouteGroupId = groupTram.Id, RouteId = route10.Id });
        await db.SaveChangesAsync();

        // ---------- Release for the complex route 24 (bus) ----------
        var release = new Release
        {
            DepotId = depot.Id, Number = "1", TransportType = 1, RouteNumber = "24",
            SchemeId = schemeWeekdays.Id, ObjectId = null
        };
        var releaseScheduleA = await db.Schedules.Where(s => s.RouteId == route24a.Id && s.SchemeId == schemeWeekdays.Id)
            .OrderBy(s => s.Id).Include(s => s.Stops).FirstAsync();
        var releaseScheduleB = await db.Schedules.Where(s => s.RouteId == route24b.Id && s.SchemeId == schemeWeekdays.Id)
            .OrderBy(s => s.Id).Include(s => s.Stops).Skip(1).FirstAsync();
        release.Schedules.Add(new ReleaseSchedule { ScheduleId = releaseScheduleA.Id });
        release.Schedules.Add(new ReleaseSchedule { ScheduleId = releaseScheduleB.Id });
        db.Releases.Add(release);
        await db.SaveChangesAsync();

        // ---------- Locator links ----------
        db.LocatorLinks.AddRange(
            new LocatorLink { DepotId = depot.Id, Title = "Онлайн-табло центра", RouteGroupId = groupCenter.Id, Token = "spb-center", Visits = 12, LastUsedAtUtc = DateTime.UtcNow.AddHours(-2) },
            new LocatorLink { DepotId = depot.Id, Title = "Все маршруты", RouteGroupId = null, Token = "spb-all" });

        // ---------- Server notification example ----------
        db.ServerNotifications.Add(new ServerNotification
        {
            DepotId = depot.Id, Name = "NimBus notifications", Url = "https://example.com/hooks/transport",
            Method = "POST", EventTypesMask = 1 | 32 | 128 | 256 | 2048, IsActive = false
        });

        await db.SaveChangesAsync();

        var gen = scope.ServiceProvider.GetRequiredService<TripGenerationService>();
        var today = TimeUtil.LocalDate(depot, DateTime.UtcNow);
        for (int d = 0; d < 3; d++)
            await gen.GenerateTripsAsync(depot.Id, today.AddDays(d));

        // Add a couple of demo notifications.
        db.Notifications.Add(new Notification
        {
            DepotId = depot.Id, AccountId = owner.Id, Type = "trip",
            Title = "Рейс 24 отправлен", Message = "Транспортное средство вышло на маршрут 24 по расписанию.",
            CreatedAtUtc = DateTime.UtcNow.AddMinutes(-8)
        });
        await db.SaveChangesAsync();

        log.LogInformation("Демо-данные загружены: остановок {Stops}, маршрутов {Routes}, расписаний {Schedules}",
            stops.Count, 6, await db.Schedules.CountAsync());
    }
}
