using CorpTransport.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace CorpTransport.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<Depot> Depots => Set<Depot>();
    public DbSet<DepotPermission> DepotPermissions => Set<DepotPermission>();
    public DbSet<RouteGroup> RouteGroups => Set<RouteGroup>();
    public DbSet<RouteGroupRoute> RouteGroupRoutes => Set<RouteGroupRoute>();
    public DbSet<Stop> Stops => Set<Stop>();
    public DbSet<Route> Routes => Set<Route>();
    public DbSet<RouteStop> RouteStops => Set<RouteStop>();
    public DbSet<RouteSegment> RouteSegments => Set<RouteSegment>();
    public DbSet<RouteObject> RouteObjects => Set<RouteObject>();
    public DbSet<Schedule> Schedules => Set<Schedule>();
    public DbSet<ScheduleStop> ScheduleStops => Set<ScheduleStop>();
    public DbSet<ActionScheme> ActionSchemes => Set<ActionScheme>();
    public DbSet<Release> Releases => Set<Release>();
    public DbSet<ReleaseSchedule> ReleaseSchedules => Set<ReleaseSchedule>();
    public DbSet<Trip> Trips => Set<Trip>();
    public DbSet<TripStop> TripStops => Set<TripStop>();
    public DbSet<TripEvent> TripEvents => Set<TripEvent>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<ServerNotification> ServerNotifications => Set<ServerNotification>();
    public DbSet<LocatorLink> LocatorLinks => Set<LocatorLink>();
    public DbSet<ApiKey> ApiKeys => Set<ApiKey>();
    public DbSet<UserSettings> UserSettings => Set<UserSettings>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<TelemetryObject> TelemetryObjects => Set<TelemetryObject>();
    public DbSet<TelemetryGroup> TelemetryGroups => Set<TelemetryGroup>();
    public DbSet<TelemetryMessage> TelemetryMessages => Set<TelemetryMessage>();
    public DbSet<ImportJob> ImportJobs => Set<ImportJob>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Account>(e =>
        {
            e.HasIndex(x => x.Login).IsUnique();
            e.HasOne(x => x.Parent).WithMany().HasForeignKey(x => x.ParentId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Depot).WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Settings).WithOne(x => x.Account).HasForeignKey<UserSettings>(x => x.AccountId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<DepotPermission>(e =>
        {
            e.HasIndex(x => new { x.DepotId, x.AccountId }).IsUnique();
            e.HasOne(x => x.Account).WithMany(x => x.Permissions).HasForeignKey(x => x.AccountId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Depot).WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<RouteGroup>(e =>
        {
            e.HasIndex(x => new { x.DepotId, x.Name }).IsUnique();
            e.HasOne<Depot>().WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<RouteGroupRoute>(e =>
        {
            e.HasKey(x => new { x.RouteGroupId, x.RouteId });
            e.HasOne(x => x.RouteGroup).WithMany(x => x.Routes).HasForeignKey(x => x.RouteGroupId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Route).WithMany().HasForeignKey(x => x.RouteId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Stop>(e =>
        {
            e.HasIndex(x => x.DepotId);
            e.HasIndex(x => new { x.DepotId, x.Name });
        });

        b.Entity<Route>(e =>
        {
            e.HasIndex(x => new { x.DepotId, x.Number });
            e.HasOne<Depot>().WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<RouteStop>(e =>
        {
            e.HasIndex(x => new { x.RouteId, x.Position });
            e.HasOne(x => x.Route).WithMany(x => x.Stops).HasForeignKey(x => x.RouteId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Stop).WithMany().HasForeignKey(x => x.StopId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<RouteSegment>(e =>
        {
            e.HasOne(x => x.Route).WithMany(x => x.Segments).HasForeignKey(x => x.RouteId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<RouteObject>(e =>
        {
            e.HasOne(x => x.Route).WithMany(x => x.BoundObjects).HasForeignKey(x => x.RouteId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Schedule>(e =>
        {
            e.HasOne(x => x.Route).WithMany(x => x.Schedules).HasForeignKey(x => x.RouteId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Scheme).WithMany().HasForeignKey(x => x.SchemeId).OnDelete(DeleteBehavior.SetNull);
        });

        b.Entity<ScheduleStop>(e =>
        {
            e.HasIndex(x => new { x.ScheduleId, x.Position });
            e.HasOne(x => x.Schedule).WithMany(x => x.Stops).HasForeignKey(x => x.ScheduleId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Stop).WithMany().HasForeignKey(x => x.StopId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ActionScheme>(e =>
        {
            e.HasIndex(x => new { x.DepotId, x.Name }).IsUnique();
            e.HasOne<Depot>().WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Release>(e =>
        {
            e.HasOne<Depot>().WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<ReleaseSchedule>(e =>
        {
            e.HasKey(x => new { x.ReleaseId, x.ScheduleId });
            e.HasOne(x => x.Release).WithMany(x => x.Schedules).HasForeignKey(x => x.ReleaseId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Schedule).WithMany().HasForeignKey(x => x.ScheduleId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Trip>(e =>
        {
            e.HasIndex(x => new { x.DepotId, x.Date });
            e.HasIndex(x => new { x.Date, x.ObjectId });
            e.HasOne(x => x.Route).WithMany().HasForeignKey(x => x.RouteId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Schedule).WithMany().HasForeignKey(x => x.ScheduleId).OnDelete(DeleteBehavior.SetNull);
            e.HasOne<Release>().WithMany().HasForeignKey(x => x.ReleaseId).OnDelete(DeleteBehavior.SetNull);
        });

        b.Entity<TripStop>(e =>
        {
            e.HasIndex(x => new { x.TripId, x.Position });
            e.HasOne(x => x.Trip).WithMany(x => x.Stops).HasForeignKey(x => x.TripId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Stop).WithMany().HasForeignKey(x => x.StopId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<TripEvent>(e =>
        {
            e.HasIndex(x => x.TripId);
            e.HasOne(x => x.Trip).WithMany(x => x.Events).HasForeignKey(x => x.TripId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Stop).WithMany().HasForeignKey(x => x.StopId).OnDelete(DeleteBehavior.SetNull);
        });

        b.Entity<ServerNotification>(e => e.HasOne<Depot>().WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade));
        b.Entity<LocatorLink>(e =>
        {
            e.HasIndex(x => x.Token).IsUnique();
            e.HasOne<Depot>().WithMany().HasForeignKey(x => x.DepotId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<ApiKey>(e =>
        {
            e.HasIndex(x => x.KeyHash).IsUnique();
            e.HasOne<Account>().WithMany().HasForeignKey(x => x.AccountId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<UserSettings>(e => e.HasIndex(x => x.AccountId).IsUnique());
        b.Entity<TelemetryMessage>(e => e.HasIndex(x => new { x.ObjectId, x.TimestampUtc }));
        b.Entity<TelemetryObject>(e => e.HasKey(x => x.Id));
        b.Entity<TelemetryGroup>(e => e.HasKey(x => x.Id));
    }
}
