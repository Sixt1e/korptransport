import {
  ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal, viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { LocatorMeta, LocatorRouteDetails, LocatorStop, LocatorVehicle } from '../../core/models';
import { MapComponent, MapLine, MapStop, MapVehicle } from '../../shared/map.component';
import { IconComponent } from '../../shared/icon.component';

interface LocatorRouteListItem {
  id: number; number: string; name: string; transportType: number; description: string | null;
  stopsCount: number; schedulesCount: number;
}
interface StopRouteItem { id: number; number: string; name: string; transportType: number; }

@Component({
  selector: 'app-locator',
  standalone: true,
  imports: [FormsModule, RouterLink, MapComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './locator.component.html',
  styleUrl: './locator.component.css'
})
export class LocatorComponent implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly map = viewChild(MapComponent);
  private pendingStopId: number | null = null;

  readonly meta = signal<LocatorMeta | null>(null);
  readonly notFound = signal(false);
  readonly stops = signal<LocatorStop[]>([]);
  readonly routes = signal<LocatorRouteListItem[]>([]);
  readonly vehicles = signal<LocatorVehicle[]>([]);
  readonly selectedStop = signal<LocatorStop | null>(null);
  readonly selectedRoute = signal<LocatorRouteDetails | null>(null);
  readonly stopRoutes = signal<StopRouteItem[]>([]);
  readonly search = signal('');
  readonly searchTab = signal<'stops' | 'routes'>('stops');
  readonly collapsed = signal(false);

  private token = '';
  private timer?: ReturnType<typeof setInterval>;

  readonly mapStops = computed<MapStop[]>(() => this.stops().map(s => ({
    id: s.id, name: s.name, lat: s.lat, lon: s.lon, typesMask: s.typesMask, description: s.description
  })));
  readonly mapLines = computed<MapLine[]>(() => {
    const route = this.selectedRoute();
    return route ? [{ points: route.line, color: '#2563eb', weight: 4 }] : [];
  });
  readonly mapVehicles = computed<MapVehicle[]>(() => {
    const route = this.selectedRoute();
    const stopRoutes = this.stopRoutes();
    const list = this.vehicles();
    const filtered = route
      ? list.filter(v => v.routeId === route.route.id)
      : this.selectedStop()
        ? list.filter(v => stopRoutes.some(r => r.id === v.routeId))
        : list;
    return filtered.map(v => ({
      objectId: v.objectId, name: v.name, lat: v.lastLat, lon: v.lastLon,
      routeNumber: v.routeNumber, transportType: (v as LocatorVehicle & { transportType?: number }).transportType ?? 1
    }));
  });
  readonly filteredStops = computed(() => {
    const term = this.search().trim().toLowerCase();
    return this.stops().filter(s => !term || s.name.toLowerCase().includes(term) || (s.description ?? '').toLowerCase().includes(term));
  });
  readonly filteredRoutes = computed(() => {
    const term = this.search().trim().toLowerCase();
    return this.routes().filter(r => !term || r.number.toLowerCase().includes(term) || r.name.toLowerCase().includes(term));
  });

  ngOnInit() {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    if (!this.token) { this.notFound.set(true); return; }
    this.api.locatorMeta(this.token).subscribe({
      next: meta => {
        this.meta.set(meta);
        const query = this.route.snapshot.queryParamMap;
        const queryRoute = Number(query.get('route'));
        const queryStop = Number(query.get('stop'));
        if (queryRoute > 0) this.openRoute(queryRoute);
        else if (queryStop > 0) this.pendingStopId = queryStop;
        this.loadStopsAndRoutes();
        this.loadVehicles();
        this.timer = setInterval(() => this.loadVehicles(), 3000);
      },
      error: () => this.notFound.set(true)
    });
  }

  ngOnDestroy() { if (this.timer) clearInterval(this.timer); }

  private loadStopsAndRoutes() {
    this.api.locatorStops(this.token).subscribe({
      next: list => {
        this.stops.set(list);
        if (this.pendingStopId !== null) {
          const stop = list.find(s => s.id === this.pendingStopId);
          this.pendingStopId = null;
          if (stop) this.selectStop(stop);
        }
      },
      error: () => { /* empty map */ }
    });
    this.api.locatorRoutes(this.token).subscribe({ next: list => this.routes.set(list), error: () => { /* empty map */ } });
  }

  private updateQuery(stopId: number | null, routeId: number | null) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { stop: stopId, route: routeId },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  private loadVehicles() {
    this.api.locatorVehicles(this.token).subscribe({
      next: list => this.vehicles.set(list),
      error: () => { /* keep last positions */ }
    });
  }

  onStopClick(stop: MapStop) {
    const found = this.stops().find(s => s.id === stop.id);
    if (found) this.selectStop(found);
  }

  selectStop(stop: LocatorStop) {
    this.selectedRoute.set(null);
    this.selectedStop.set(stop);
    this.stopRoutes.set([]);
    this.collapsed.set(false);
    this.updateQuery(stop.id, null);
    this.map()?.focusOn(stop.lat, stop.lon, 16);
    this.api.locatorStopRoutes(this.token, stop.id).subscribe({ next: list => this.stopRoutes.set(list), error: () => this.stopRoutes.set([]) });
  }

  clearStop() {
    this.selectedStop.set(null);
    this.stopRoutes.set([]);
    this.updateQuery(null, null);
  }

  openRoute(routeId: number) {
    this.selectedStop.set(null);
    this.stopRoutes.set([]);
    this.collapsed.set(false);
    this.updateQuery(null, routeId);
    this.api.locatorRouteDetails(this.token, routeId).subscribe({
      next: details => {
        this.selectedRoute.set(details);
        this.map()?.fitPoints(details.stops.map(s => ({ lat: s.lat, lon: s.lon })));
      },
      error: () => { /* ignore */ }
    });
  }

  clearRoute() {
    this.selectedRoute.set(null);
    this.updateQuery(null, null);
  }

  onVehicleClick(vehicle: MapVehicle) {
    const found = this.vehicles().find(v => v.objectId === vehicle.objectId);
    if (found) this.openRoute(found.routeId);
  }

  typeLabel(type: number): string {
    return type === 1 ? 'Автобус' : type === 2 ? 'Троллейбус' : type === 3 ? 'Трамвай' : type === 4 ? 'Маршрутное такси' : 'Транспорт';
  }
  typeColor(type: number): string {
    return type === 2 ? '#7c3aed' : type === 3 ? '#ea580c' : type === 4 ? '#059669' : '#2563eb';
  }
  typeColorByMask(mask: number): string {
    if (mask & 8) return '#059669';
    if (mask & 4) return '#ea580c';
    if (mask & 2) return '#7c3aed';
    if (mask & 1) return '#2563eb';
    return '#94a3b8';
  }
}
