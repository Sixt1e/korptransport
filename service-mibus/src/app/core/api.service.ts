import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../environments/environment';
import {
  AccountDto, ApiKeyDto, ComplexRoute, Dashboard, GtfsPreview, KmlElement, LocatorLinkDto, LocatorMeta,
  LocatorRouteDetails, LocatorVehicle, LoginResponse, Me, NotificationDto, Paged, PermissionDto, Release,
  ReportDetailedItem, ReportResponse, RouteDetails, RouteGroup, RouteListItem, ScheduleDto, SchemeDto,
  ServerNotificationDto, StopDto, TrackingLiveResponse, TripDetails, TripDto, UserSettings
} from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBase;

  private params(values: Record<string, unknown>): HttpParams {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(values)) {
      if (value === null || value === undefined || value === '') continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== null && item !== undefined && item !== '') params = params.append(key, String(item));
        }
      } else {
        params = params.set(key, String(value));
      }
    }
    return params;
  }

  // ---------- Auth ----------
  login(login: string, password: string) {
    return this.http.post<LoginResponse>(`${this.base}/auth/login`, { login, password });
  }
  refresh(refreshToken: string) {
    return this.http.post<LoginResponse>(`${this.base}/auth/refresh`, { refreshToken });
  }
  logout(refreshToken: string | null) {
    return this.http.post<void>(`${this.base}/auth/logout`, { refreshToken: refreshToken ?? '' });
  }
  me() { return this.http.get<Me>(`${this.base}/auth/me`); }

  // ---------- Accounts / activation ----------
  accountsTree() { return this.http.get<AccountDto[]>(`${this.base}/accounts/tree`); }
  createAccount(body: unknown) { return this.http.post<AccountDto>(`${this.base}/accounts`, body); }
  updateAccount(id: number, body: unknown) { return this.http.put<AccountDto>(`${this.base}/accounts/${id}`, body); }
  activateDepot(id: number) { return this.http.post(`${this.base}/accounts/${id}/activate-depot`, {}); }
  deactivateDepot(id: number) { return this.http.post(`${this.base}/accounts/${id}/deactivate-depot`, {}); }

  // ---------- Depots & permissions ----------
  getDepot(id: number) { return this.http.get<Record<string, unknown>>(`${this.base}/depots/${id}`); }
  updateDepotSettings(id: number, body: unknown) { return this.http.put<Record<string, unknown>>(`${this.base}/depots/${id}/settings`, body); }
  getPermissions(id: number) { return this.http.get<PermissionDto[]>(`${this.base}/depots/${id}/permissions`); }
  updatePermission(depotId: number, accountId: number, body: unknown) {
    return this.http.put(`${this.base}/depots/${depotId}/permissions/${accountId}`, body);
  }
  getRouteGroups(id: number) { return this.http.get<RouteGroup[]>(`${this.base}/depots/${id}/route-groups`); }
  createRouteGroup(id: number, body: unknown) { return this.http.post<RouteGroup>(`${this.base}/depots/${id}/route-groups`, body); }
  updateRouteGroup(id: number, gid: number, body: unknown) { return this.http.put<RouteGroup>(`${this.base}/depots/${id}/route-groups/${gid}`, body); }
  deleteRouteGroup(id: number, gid: number) { return this.http.delete<void>(`${this.base}/depots/${id}/route-groups/${gid}`); }

  // ---------- Locator links & webhooks ----------
  getLocatorLinks(id: number) { return this.http.get<LocatorLinkDto[]>(`${this.base}/depots/${id}/locator-links`); }
  createLocatorLink(id: number, body: unknown) { return this.http.post<LocatorLinkDto>(`${this.base}/depots/${id}/locator-links`, body); }
  updateLocatorLink(id: number, body: unknown) { return this.http.put(`${this.base}/locator-links/${id}`, body); }
  deleteLocatorLink(id: number) { return this.http.delete<void>(`${this.base}/locator-links/${id}`); }
  getServerNotifications(id: number) { return this.http.get<ServerNotificationDto[]>(`${this.base}/depots/${id}/server-notifications`); }
  createServerNotification(id: number, body: unknown) { return this.http.post<ServerNotificationDto>(`${this.base}/depots/${id}/server-notifications`, body); }
  updateServerNotification(id: number, body: unknown) { return this.http.put<ServerNotificationDto>(`${this.base}/server-notifications/${id}`, body); }
  deleteServerNotification(id: number) { return this.http.delete<void>(`${this.base}/server-notifications/${id}`); }

  // ---------- Action schemes ----------
  getSchemes(depotId: number) { return this.http.get<SchemeDto[]>(`${this.base}/action-schemes`, { params: this.params({ depotId }) }); }
  createScheme(depotId: number, body: unknown) {
    return this.http.post<SchemeDto>(`${this.base}/action-schemes`, body, { params: this.params({ depotId }) });
  }
  updateScheme(id: number, body: unknown) { return this.http.put<SchemeDto>(`${this.base}/action-schemes/${id}`, body); }
  deleteScheme(id: number) { return this.http.delete<void>(`${this.base}/action-schemes/${id}`); }

  // ---------- Dashboard ----------
  getDashboard(depotId: number) {
    return this.http.get<Dashboard>(`${this.base}/dashboard`, { params: this.params({ depotId }) });
  }

  getObjects(depotId: number) {
    return this.http.get<{ objects: { id: string; name: string; groupId: string | null; groupName: string | null }[]; groups: { id: string; name: string }[] }>(
      `${this.base}/objects`, { params: this.params({ depotId }) });
  }

  // ---------- Stops ----------
  listStops(depotId: number, search?: string, type?: number | null, pageSize = 500) {
    return this.http.get<Paged<StopDto>>(`${this.base}/stops`, { params: this.params({ depotId, search, type, page: 1, pageSize }) });
  }
  getStop(id: number) { return this.http.get<StopDto>(`${this.base}/stops/${id}`); }
  createStop(body: unknown) { return this.http.post<StopDto>(`${this.base}/stops`, body); }
  updateStop(id: number, body: unknown) { return this.http.put<StopDto>(`${this.base}/stops/${id}`, body); }
  deleteStop(id: number) { return this.http.delete<void>(`${this.base}/stops/${id}`); }
  bulkDeleteStops(ids: number[]) { return this.http.post<{ deleted: number[]; blocked: { id: number; name: string; reason: string }[] }>(`${this.base}/stops/bulk-delete`, { ids }); }
  stopImportPreview(depotId: number, file: File) {
    const form = new FormData();
    form.append('depotId', String(depotId));
    form.append('file', file);
    return this.http.post<{ elements: KmlElement[]; warnings: string[] }>(`${this.base}/stops/import`, form);
  }
  stopImportConfirm(body: unknown) { return this.http.post<{ created: number; warnings: string[] }>(`${this.base}/stops/import/confirm`, body); }
  stopExportKml(depotId: number) { return this.http.get(`${this.base}/stops/export/kml`, { params: this.params({ depotId }), responseType: 'blob' }); }

  // ---------- Routes ----------
  listRoutes(depotId: number, type?: number | null, search?: string, pageSize = 300) {
    return this.http.get<Paged<RouteListItem>>(`${this.base}/routes`, { params: this.params({ depotId, type, search, page: 1, pageSize }) });
  }
  getRoute(id: number) { return this.http.get<RouteDetails>(`${this.base}/routes/${id}`); }
  createRoute(body: unknown) { return this.http.post<RouteDetails>(`${this.base}/routes`, body); }
  updateRoute(id: number, body: unknown) { return this.http.put<RouteDetails>(`${this.base}/routes/${id}`, body); }
  deleteRoute(id: number) { return this.http.delete<void>(`${this.base}/routes/${id}`); }
  copyRoute(id: number) { return this.http.post<RouteDetails>(`${this.base}/routes/${id}/copy`, {}); }
  updateRouteStops(id: number, body: unknown) { return this.http.put<RouteDetails>(`${this.base}/routes/${id}/stops`, body); }
  updateRouteSegment(id: number, body: unknown) { return this.http.put(`${this.base}/routes/${id}/segments`, body); }
  addRing(id: number, force = false) { return this.http.post<RouteDetails>(`${this.base}/routes/${id}/ring`, { force }); }
  removeRing(id: number) { return this.http.delete<RouteDetails>(`${this.base}/routes/${id}/ring`); }
  getRouteObjects(id: number) {
    return this.http.get<{ autoAssign: boolean; objects: { objectId: string; name: string }[]; groups: { objectId: string; name: string }[]; availableObjects: { id: string; name: string; groupId: string | null }[]; availableGroups: { id: string; name: string }[] }>(`${this.base}/routes/${id}/objects`);
  }
  updateRouteObjects(id: number, body: unknown) { return this.http.put(`${this.base}/routes/${id}/objects`, body); }
  bulkEnableRoutes(ids: number[], enabled: boolean) { return this.http.post(`${this.base}/routes/bulk-enable`, { ids, enabled }); }
  bulkBindRoutes(body: unknown) { return this.http.post(`${this.base}/routes/bulk-bind-objects`, body); }
  bulkDeleteRoutes(ids: number[]) { return this.http.post(`${this.base}/routes/bulk-delete`, { ids }); }

  // ---------- Schedules ----------
  listSchedules(routeId: number, schemeId?: number | null) {
    return this.http.get<ScheduleDto[]>(`${this.base}/routes/${routeId}/schedules`, { params: this.params({ schemeId }) });
  }
  createSchedule(routeId: number, body: unknown) { return this.http.post<ScheduleDto>(`${this.base}/routes/${routeId}/schedules`, body); }
  updateSchedule(id: number, body: unknown) { return this.http.put<ScheduleDto>(`${this.base}/schedules/${id}`, body); }
  deleteSchedule(id: number) { return this.http.delete<void>(`${this.base}/schedules/${id}`); }
  copySchedule(routeId: number, body: unknown) { return this.http.post<ScheduleDto>(`${this.base}/routes/${routeId}/schedules/copy`, body); }
  bulkUpdateSchedules(body: unknown) { return this.http.post(`${this.base}/schedules/bulk-update`, body); }
  bulkDeleteSchedules(ids: number[]) { return this.http.post(`${this.base}/schedules/bulk-delete`, { ids }); }
  previewSchedule(body: unknown) { return this.http.post<{ stops: { stopId: number; timeMinutes: number; dayOffset: number; time: string }[]; durationMinutes: number }>(`${this.base}/schedules/preview`, body); }
  setScheduleObject(id: number, objectId: string | null) { return this.http.put<ScheduleDto>(`${this.base}/schedules/${id}/object`, { objectId }); }

  // ---------- Releases / complex routes ----------
  listComplexRoutes(depotId: number, type?: number | null, search?: string) {
    return this.http.get<ComplexRoute[]>(`${this.base}/complex-routes`, { params: this.params({ depotId, type, search }) });
  }
  listReleases(depotId: number, number: string, type: number, schemeId?: number | null) {
    return this.http.get<Release[]>(`${this.base}/complex-routes/${encodeURIComponent(number)}/${type}/releases`, { params: this.params({ depotId, schemeId }) });
  }
  createRelease(depotId: number, number: string, type: number, body: unknown) {
    return this.http.post<Release>(`${this.base}/complex-routes/${encodeURIComponent(number)}/${type}/releases`, body, { params: this.params({ depotId }) });
  }
  updateRelease(id: number, body: unknown) { return this.http.put<Release>(`${this.base}/releases/${id}`, body); }
  deleteRelease(id: number) { return this.http.delete<void>(`${this.base}/releases/${id}`); }
  assignReleaseObject(id: number, objectId: string | null) { return this.http.put(`${this.base}/releases/${id}/object`, { objectId }); }

  // ---------- Trips ----------
  listTrips(depotId: number, date?: string | null, groupBy?: string, filter?: string, type?: number | null, search?: string) {
    return this.http.get<{ date: string; trips: TripDto[]; counts: { all: number; active: number; overlapping: number; noObject: number; planned: number; completed: number; cancelled: number } }>(
      `${this.base}/trips`, { params: this.params({ depotId, date, groupBy, filter, type, search }) });
  }
  getTrip(id: number) { return this.http.get<TripDetails>(`${this.base}/trips/${id}`); }
  setTripObject(id: number, objectId: string | null) { return this.http.put<TripDto>(`${this.base}/trips/${id}/object`, { objectId }); }
  cancelTrip(id: number) { return this.http.post<TripDto>(`${this.base}/trips/${id}/cancel`, {}); }
  restoreTrip(id: number) { return this.http.post<TripDto>(`${this.base}/trips/${id}/restore`, {}); }
  printTrip(id: number) { return this.http.get<Record<string, unknown>>(`${this.base}/trips/${id}/print`); }

  // ---------- Tracking & notifications ----------
  getTrackingLive(depotId: number) { return this.http.get<TrackingLiveResponse>(`${this.base}/tracking/live`, { params: this.params({ depotId }) }); }
  getTrackingTrip(id: number) { return this.http.get<{ trip: TripDto; stops: import('./models').TripStop[]; events: import('./models').TripEvent[]; position: { lastLat: number; lastLon: number; lastSpeed: number | null; lastSeenAtUtc: string } | null; deviationMinutes: number; staleMinutes: number }>(`${this.base}/tracking/trip/${id}`); }
  getTrackingTrack(id: number) { return this.http.get<{ timestampUtc: string; lat: number; lon: number; speed: number; course: number }[]>(`${this.base}/tracking/trip/${id}/track`); }
  getNotifications() { return this.http.get<NotificationDto[]>(`${this.base}/notifications`); }
  readNotification(id: number) { return this.http.put<void>(`${this.base}/notifications/${id}/read`, {}); }
  readAllNotifications() { return this.http.post<{ read: number }>(`${this.base}/notifications/read-all`, {}); }

  // ---------- Reports ----------
  getReportBase(depotId: number, from?: string, to?: string, routeIds?: number[], objectIds?: string[], search?: string) {
    return this.http.get<ReportResponse>(`${this.base}/reports/base`, { params: this.params({ depotId, from, to, routeIds, objectIds, search }) });
  }
  getReportDetailed(depotId: number, from?: string, to?: string, routeIds?: number[], objectIds?: string[], search?: string) {
    return this.http.get<{ from: string; to: string; total: number; items: ReportDetailedItem[] }>(`${this.base}/reports/detailed`, { params: this.params({ depotId, from, to, routeIds, objectIds, search }) });
  }
  getReportComplex(depotId: number, number: string, type: number, from?: string, to?: string) {
    return this.http.get<ReportResponse>(`${this.base}/reports/complex-route`, { params: this.params({ depotId, number, type, from, to }) });
  }
  getReportRouteGroup(depotId: number, groupId: number, from?: string, to?: string) {
    return this.http.get<ReportResponse>(`${this.base}/reports/route-group`, { params: this.params({ depotId, groupId, from, to }) });
  }
  getReportObjectGroup(depotId: number, groupIds: string[], from?: string, to?: string) {
    return this.http.get<ReportResponse>(`${this.base}/reports/object-group`, { params: this.params({ depotId, groupIds, from, to }) });
  }
  getReportTripMap(tripId: number) { return this.http.get<import('./models').ReportMapData>(`${this.base}/reports/trip/${tripId}/map`); }
  exportReport(depotId: number, format: 'csv' | 'xlsx', from?: string, to?: string, routeIds?: number[], objectIds?: string[]) {
    return this.http.get(`${this.base}/reports/export`, { params: this.params({ depotId, format, from, to, routeIds, objectIds }), responseType: 'blob' });
  }

  // ---------- API keys & settings ----------
  getApiKeys() { return this.http.get<ApiKeyDto[]>(`${this.base}/api-keys`); }
  createApiKey(body: unknown) { return this.http.post<{ id: number; token: string; prefix: string; description: string; permissions: string }>(`${this.base}/api-keys`, body); }
  deleteApiKey(id: number) { return this.http.delete<void>(`${this.base}/api-keys/${id}`); }
  getApiKeyStats(id: number) { return this.http.get<{ id: number; requestCount: number; lastUsedAtUtc: string | null; isValid: boolean }>(`${this.base}/api-keys/${id}/stats`); }
  getSettings() { return this.http.get<UserSettings>(`${this.base}/users/me/settings`); }
  updateSettings(body: unknown) { return this.http.put<UserSettings>(`${this.base}/users/me/settings`, body); }
  updateNotificationSettings(body: unknown) { return this.http.put<UserSettings>(`${this.base}/users/me/notification-settings`, body); }

  // ---------- GTFS ----------
  gtfsExport(body: unknown) { return this.http.post(`${this.base}/gtfs/export`, body, { responseType: 'blob' }); }
  gtfsPreview(depotId: number, file: File) {
    const form = new FormData();
    form.append('depotId', String(depotId));
    form.append('file', file);
    return this.http.post<GtfsPreview>(`${this.base}/gtfs/import/preview`, form);
  }
  gtfsConfirm(body: unknown) { return this.http.post<{ jobId: number; created: number; updated: number; skipped: number; warnings: string[]; mode: string }>(`${this.base}/gtfs/import/confirm`, body); }
  gtfsJob(id: number) { return this.http.get<Record<string, unknown>>(`${this.base}/gtfs/import/${id}`); }

  // ---------- Public locator ----------
  locatorMeta(token: string) { return this.http.get<LocatorMeta>(`${this.base}/locator/${token}`); }
  locatorStops(token: string, search?: string) { return this.http.get<import('./models').LocatorStop[]>(`${this.base}/locator/${token}/stops`, { params: this.params({ search }) }); }
  locatorRoutes(token: string, search?: string, type?: number | null) { return this.http.get<{ id: number; number: string; name: string; transportType: number; description: string | null; stopsCount: number; schedulesCount: number }[]>(`${this.base}/locator/${token}/routes`, { params: this.params({ search, type }) }); }
  locatorRouteDetails(token: string, routeId: number) { return this.http.get<LocatorRouteDetails>(`${this.base}/locator/${token}/routes/${routeId}`); }
  locatorStopRoutes(token: string, stopId: number) { return this.http.get<{ id: number; number: string; name: string; transportType: number }[]>(`${this.base}/locator/${token}/stops/${stopId}`); }
  locatorVehicles(token: string) { return this.http.get<LocatorVehicle[]>(`${this.base}/locator/${token}/vehicles`); }
  locatorVehicleRoute(token: string, objectId: string) { return this.http.get<Record<string, unknown>>(`${this.base}/locator/${token}/vehicles/${objectId}`); }
}
