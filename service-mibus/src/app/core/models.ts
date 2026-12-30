export interface DepotAccess {
  id: number; name: string; timezone: string; dstMode: string; online20Enabled: boolean;
  activationType: string; activationOffsetMinutes: number; isDepotActive: boolean;
  isAdmin: boolean; depotAdmin: boolean; schemes: boolean;
  stopsCreate: boolean; stopsEdit: boolean; stopsDelete: boolean;
  routesView: boolean; routesEdit: boolean; objectsBind: boolean;
  trips: boolean; tracking: boolean; routeGroupId: number | null;
}

export interface UserSettings {
  accountId: number; language: string; dateFormat: string; tooltips: boolean; developerMode: boolean;
  deviationMinutes: number; staleMinutes: number; notificationTypesMask: number; inAppNotifications: boolean;
  completionThresholdPercent: number; selectedDepotId: number | null;
}

export interface Me {
  id: number; login: string; name: string; role: string; depotId: number | null; depotName: string | null;
  isServiceAdmin: boolean; isDepotActive: boolean; depots: DepotAccess[]; settings: UserSettings;
  unreadNotifications: number;
}

export interface LoginResponse { accessToken: string; refreshToken: string; user: Me; }
export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number; }

export interface StopDto {
  id: number; name: string; description: string | null; typesMask: number;
  shapeType: string; lat: number; lon: number; radiusMeters: number; polygonGeoJson: string | null;
  routeCount: number; routes: string[];
}

export interface RouteListItem {
  id: number; depotId: number; number: string; name: string; description: string | null;
  transportType: number; isEnabled: boolean; isRing: boolean; autoAssign: boolean;
  stopsCount: number; schedulesCount: number; boundObjectsCount: number;
  createdAtUtc: string; updatedAtUtc: string;
}

export interface RouteStop {
  id: number; position: number; stopId: number; stopName: string; stopDescription: string | null;
  typesMask: number; lat: number; lon: number; shapeType: string; radiusMeters: number; polygonGeoJson: string | null;
}

export interface ScheduleStop {
  position: number; stopId: number; stopName: string; timeMinutes: number; dayOffset: number;
  isMandatory: boolean; lat: number; lon: number;
}

export interface ScheduleDto {
  id: number; routeId: number; type: string; schemeId: number | null; schemeName: string | null;
  objectId: string | null; objectName: string | null; relativePeriodMinutes: number | null;
  stops: ScheduleStop[]; isValid: boolean; errors: string[];
}

export interface RouteObjectDto { objectId: string; isGroup: boolean; name: string; }

export interface RouteDetails {
  id: number; depotId: number; number: string; name: string; description: string | null;
  transportType: number; isEnabled: boolean; isRing: boolean; autoAssign: boolean; isDeleted: boolean;
  createdAtUtc: string; updatedAtUtc: string;
  stops: RouteStop[]; schedules: ScheduleDto[]; objects: RouteObjectDto[];
}

export interface TripDto {
  id: number; routeId: number; routeNumber: string; routeName: string; transportType: number;
  scheduleId: number | null; releaseId: number | null; objectId: string | null; objectName: string | null;
  date: string; plannedStartUtc: string; plannedEndUtc: string; activationAtUtc: string;
  status: number; result: string | null; isPart: boolean; startedAtUtc: string | null;
  completedAtUtc: string | null; cancelledAtUtc: string | null; stopsCount: number; visitedCount: number;
  deviationMinutes: number | null; overlapping: boolean; isRelative: boolean;
}

export interface TripStop {
  id: number; position: number; stopId: number; stopName: string; plannedUtc: string | null;
  actualEntryUtc: string | null; actualExitUtc: string | null; deviationMinutes: number | null;
  status: string; isFirst: boolean; isLast: boolean; lat: number; lon: number;
}

export interface TripEvent {
  id: number; tp: number; stopId: number | null; stopName: string | null; timestampUtc: string; message: string | null;
  objectId: string | null;
}

export interface TripDetails { trip: TripDto; stops: TripStop[]; events: TripEvent[]; }

export interface LiveTrip {
  trip: TripDto; trackingStatus: string; nextStopId: number | null; nextStopName: string | null;
  isStale: boolean; lastLat: number | null; lastLon: number | null; lastSpeed: number | null;
  lastSeenAtUtc: string | null;
}

export interface TrackingSummary { all: number; late: number; ahead: number; noShow: number; noObject: number; ok: number; }

export interface TrackingLiveResponse {
  generatedAtUtc: string; deviationThresholdMinutes: number; staleMinutes: number; live: LiveTrip[]; summary: TrackingSummary;
}

export interface Dashboard {
  depotId: number; date: string; generatedAtUtc: string;
  permissions: { hasStops: boolean; hasRoutes: boolean; hasTrips: boolean; hasTracking: boolean; isAdmin: boolean };
  stops: { total: number; bus: number; trolleybus: number; tram: number; minibus: number; none: number };
  routes: { total: number; bus: number; trolleybus: number; tram: number; minibus: number; disabled: number; schedulesTotal: number; withoutSchedules: number };
  trips: { remainingToday: number; activeNow: number; overlapping: number; noObject: number };
  tracking: { all: number; late: number; ahead: number; noShow: number; noObject: number; ok: number };
}

export interface ReportRow {
  key: string; label: string; trips: number; completed: number; ok: number; part: number; missed: number;
  early: number; cancelled: number; active: number; planned: number; avgDeviationMinutes: number | null;
}

export interface ReportTotals {
  trips: number; completed: number; ok: number; part: number; missed: number; early: number;
  cancelled: number; active: number; planned: number; avgDeviationMinutes: number | null; completedPercent: number;
}

export interface ReportResponse {
  from: string; to: string; totals: ReportTotals; byRoute: ReportRow[]; byObject: ReportRow[]; byDate: ReportRow[]; tripCount: number;
}

export interface ReportDetailedItem {
  trip: TripDto;
  stops: {
    position: number; stopId: number; stop: string; plannedUtc: string | null; actualEntryUtc: string | null;
    actualExitUtc: string | null; deviation: number | null; status: string; isFirst: boolean; isLast: boolean;
  }[];
}

export interface ReportDetailedResponse { from: string; to: string; total: number; items: ReportDetailedItem[]; }

export interface ReportMapStop {
  position: number; stopId: number; name: string; plannedUtc: string | null; actualEntryUtc: string | null;
  actualExitUtc: string | null; deviation: number | null; status: string; isFirst: boolean; isLast: boolean;
  lat: number; lon: number;
}

export interface ReportMapData {
  trip: TripDto; routeNumber: string; routeName: string;
  stops: ReportMapStop[];
  track: { timestampUtc: string; lat: number; lon: number; speed: number; course: number }[];
  events: { id: number; tp: number; timestampUtc: string; stop: string | null; message: string | null }[];
  line: { lat: number; lon: number }[];
}

export interface ComplexRoute {
  number: string; transportType: number; routeIds: number[]; routeNames: string[];
  releasesCount: number; schedulesCount: number; objectsCount: number;
}

export interface Release {
  id: number; depotId: number; number: string; transportType: number; routeNumber: string;
  schemeId: number | null; schemeName: string | null; objectId: string | null; objectName: string | null;
  schedules: ScheduleDto[];
}

export interface PermissionDto {
  id: number; depotId: number; accountId: number; accountName: string; login: string; role: string;
  depotAdmin: boolean; schemes: boolean; stopsCreate: boolean; stopsEdit: boolean; stopsDelete: boolean;
  routesView: boolean; routesEdit: boolean; objectsBind: boolean; trips: boolean; tracking: boolean;
  routeGroupId: number | null; routeGroupName: string | null;
}

export interface AccountDto {
  id: number; login: string; name: string; role: string; parentId: number | null; depotId: number | null;
  depotName: string | null; isDepotActive: boolean; isActive: boolean; permissions: PermissionDto[];
}

export interface SchemeDto {
  id: number; depotId: number; name: string; inactiveDaysMask: number; seasonStart: string | null;
  seasonEnd: string | null; excludedDates: string; createdAtUtc: string; schedulesCount: number;
}

export interface ApiKeyDto {
  id: number; description: string; prefix: string; permissions: string; createdAtUtc: string;
  lastUsedAtUtc: string | null; requestCount: number; isValid: boolean;
}

export interface LocatorLinkDto {
  id: number; title: string; routeGroupId: number | null; routeGroupName: string | null;
  token: string; lastUsedAtUtc: string | null; visits: number;
}

export interface ServerNotificationDto {
  id: number; depotId: number; name: string; url: string; method: string; eventTypesMask: number;
  isActive: boolean; createdAtUtc: string; lastTriggeredAtUtc: string | null;
}

export interface NotificationDto {
  id: number; depotId: number; tripId: number | null; type: string; title: string; message: string;
  isRead: boolean; createdAtUtc: string;
}

export interface TelemetryObject {
  id: string; name: string; groupId: string | null; groupName?: string | null;
  lastLat?: number | null; lastLon?: number | null; lastSpeed?: number | null; lastSeenAtUtc?: string | null;
}
export interface TelemetryGroup { id: string; name: string; }
export interface RouteGroup {
  id: number; depotId: number; name: string; routeIds: number[];
  routes: { id: number; number: string; name: string; transportType: number; isEnabled: boolean }[];
}

export interface KmlElement {
  name: string; description: string | null; shapeType: string; lat: number; lon: number;
  radiusMeters: number | null; polygonGeoJson: string | null;
}

export interface GtfsPreview {
  importId: string;
  stops: { stopId: string; name: string; description: string | null; lat: number; lon: number }[];
  routes: { routeId: string; shortName: string; longName: string; transportType: number; trips: number; stopsCount: number }[];
  schemes: { serviceId: string; startDate: string; endDate: string }[];
  warnings: string[];
  counts: { stops: number; routes: number; trips: number };
}

export interface LocatorMeta {
  title: string; token: string; depotId: number; depotName: string; timezone: string;
  routeGroupId: number | null; routeGroupName: string | null; online: boolean; generatedAtUtc: string;
}

export interface LocatorStop {
  id: number; name: string; description: string | null; typesMask: number; lat: number; lon: number;
}

export interface LocatorArrival {
  tripId: number; objectId: string | null; objectName: string; plannedUtc: string; estimatedUtc: string;
  deviationMinutes: number | null; minutes: number; text: string; isSpecial: boolean;
}

export interface LocatorRouteStop {
  position: number; stopId: number; name: string; description: string | null; lat: number; lon: number;
  next: LocatorArrival | null; following: LocatorArrival | null;
}

export interface LocatorRouteDetails {
  route: { id: number; number: string; name: string; transportType: number; description: string | null };
  stops: LocatorRouteStop[];
  line: { lat: number; lon: number }[];
}

export interface LocatorVehicle {
  objectId: string; name: string; lastLat: number; lastLon: number; lastSpeed: number | null;
  lastSeenAtUtc: string; tripId: number; routeId: number; routeNumber: string; routeName: string;
}
