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
  template: `
    <div class="locator-page">
      <header class="locator-header">
        <div class="row">
          <div class="brand-mark" style="width:38px;height:38px;font-size:14px">КТ</div>
          <div>
            <div class="locator-title">{{ meta()?.title || 'Локатор' }}</div>
            <div class="locator-sub">{{ meta()?.depotName }} · обновление каждые 3 с @if (meta()?.routeGroupName) { · {{ meta()!.routeGroupName }} }</div>
          </div>
        </div>
        <div class="row">
          <a class="btn btn-sm btn-soft" routerLink="/login"><app-icon name="arrow" [size]="15" /> Войти в систему</a>
        </div>
      </header>

      @if (meta(); as m) {
        <div class="locator-body">
          <div class="locator-map">
            <app-map [stops]="mapStops()" [lines]="mapLines()" [vehicles]="mapVehicles()"
                     [selectedStopId]="selectedStop()?.id ?? null" [autoFit]="true"
                     (stopClick)="onStopClick($event)" (vehicleClick)="onVehicleClick($event)" />
          </div>

          <aside class="locator-panel" [class.collapsed]="collapsed()">
            <div class="locator-panel-head">
              <b>{{ collapsed() ? 'Поиск' : selectedRoute() ? 'Маршрут' : selectedStop() ? 'Остановка' : 'Поиск по транспорту' }}</b>
              <button class="btn-icon" type="button" (click)="collapsed.set(!collapsed())" [title]="collapsed() ? 'Развернуть' : 'Свернуть'">
                <app-icon [name]="collapsed() ? 'chevron-down' : 'chevron-left'" [size]="16" />
              </button>
            </div>
            @if (!collapsed()) {
              @if (selectedRoute(); as rd) {
                <div class="locator-panel-body">
                  <button class="btn btn-sm btn-ghost" type="button" (click)="clearRoute()">← Назад к поиску</button>
                  <div class="route-head">
                    <span class="badge" [style.background]="typeColor(rd.route.transportType) + '18'" [style.color]="typeColor(rd.route.transportType)">{{ typeLabel(rd.route.transportType) }}</span>
                    <h2>{{ rd.route.number }}</h2>
                  </div>
                  <div class="small muted" style="margin-bottom:10px">{{ rd.route.name }}</div>
                  <div class="small muted" style="margin-bottom:8px">Ближайшее и следующее прибытие:</div>
                  <div class="route-stops">
                    @for (s of rd.stops; track s.position) {
                      <div class="route-stop">
                        <div class="route-stop-name"><span class="muted tiny">{{ s.position + 1 }}</span> {{ s.name }}</div>
                        <div class="route-stop-times">
                          @if (s.next) {
                            <span class="arrival"><b>{{ s.next.text }}</b> · {{ s.next.objectName }}@if (s.next.deviationMinutes !== null && s.next.deviationMinutes !== 0) { <span class="muted"> ({{ s.next.deviationMinutes > 0 ? '+' : '' }}{{ s.next.deviationMinutes }} мин)</span> }</span>
                          } @else { <span class="muted small">Нет данных</span> }
                          @if (s.following) { <span class="arrival following">следующее: {{ s.following.text }} · {{ s.following.objectName }}</span> }
                        </div>
                      </div>
                    }
                  </div>
                </div>
              } @else if (selectedStop(); as stop) {
                <div class="locator-panel-body">
                  <button class="btn btn-sm btn-ghost" type="button" (click)="clearStop()">← Назад к поиску</button>
                  <h2 style="margin-top:8px">{{ stop.name }}</h2>
                  <div class="small muted">{{ stop.description }}</div>
                  <div class="divider"></div>
                  <div class="small muted" style="margin-bottom:8px">Маршруты через остановку ({{ stopRoutes().length }})</div>
                  <div class="stack">
                    @for (r of stopRoutes(); track r.id) {
                      <button class="btn" type="button" style="justify-content:space-between" (click)="openRoute(r.id)">
                        <span><b>{{ r.number }}</b> · {{ r.name }}</span>
                        <span class="muted small">{{ typeLabel(r.transportType) }} →</span>
                      </button>
                    } @empty { <div class="empty small">Маршрутов нет</div> }
                  </div>
                </div>
              } @else {
                <div class="locator-panel-body">
                  <div class="pill-tabs" style="width:100%;margin-bottom:10px">
                    <button type="button" class="pill-tab" [class.active]="searchTab() === 'stops'" (click)="searchTab.set('stops')">Остановки</button>
                    <button type="button" class="pill-tab" [class.active]="searchTab() === 'routes'" (click)="searchTab.set('routes')">Маршруты</button>
                  </div>
                  <div class="search" style="margin-bottom:10px">
                    <input class="input" placeholder="Поиск" [ngModel]="search()" (ngModelChange)="search.set($event)" />
                  </div>
                  <div class="search-results">
                    @if (searchTab() === 'stops') {
                      @for (s of filteredStops(); track s.id) {
                        <button class="search-item" type="button" (click)="selectStop(s)">
                          <span class="search-dot" [style.background]="typeColorByMask(s.typesMask)"></span>
                          <span class="grow"><b>{{ s.name }}</b><small>{{ s.description }}</small></span>
                        </button>
                      } @empty { <div class="empty small">Остановки не найдены</div> }
                    } @else {
                      @for (r of filteredRoutes(); track r.id) {
                        <button class="search-item" type="button" (click)="openRoute(r.id)">
                          <span class="badge" [style.background]="typeColor(r.transportType) + '18'" [style.color]="typeColor(r.transportType)">{{ r.number }}</span>
                          <span class="grow"><b>{{ r.name }}</b><small>{{ typeLabel(r.transportType) }} · {{ r.stopsCount }} ост.</small></span>
                          <span class="muted">→</span>
                        </button>
                      } @empty { <div class="empty small">Маршруты не найдены</div> }
                    }
                  </div>
                </div>
              }
            }
          </aside>
        </div>
      } @else if (notFound()) {
        <div class="locator-not-found">
          <div class="brand-mark" style="width:48px;height:48px">КТ</div>
          <h1>Ссылка локатора не найдена</h1>
          <p class="muted">Ссылка удалена или недоступна. Попробуйте открыть <a routerLink="/locator/spb-center">демо-локатор</a>.</p>
        </div>
      } @else {
        <div class="locator-not-found"><div class="spinner"></div><p class="muted">Загружаем локатор…</p></div>
      }
    </div>
  `,
  styles: [`
    .locator-page { height: 100vh; display: flex; flex-direction: column; background: #eef3f9; overflow: hidden; }
    .locator-header { height: 64px; flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 18px; background: rgba(255,255,255,.96); border-bottom: 1px solid var(--border); z-index: 10; }
    .locator-title { font-weight: 800; font-size: 15px; line-height: 1.1; }
    .locator-sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
    .locator-body { position: relative; flex: 1; min-height: 0; }
    .locator-map { position: absolute; inset: 0; z-index: 1; }
    .locator-map app-map { display: block; height: 100%; }
    .locator-panel { position: absolute; left: 16px; top: 16px; bottom: 16px; width: 360px; max-width: calc(100vw - 32px); background: #fff; border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 20px 60px rgba(15,23,42,.2); z-index: 20; display: flex; flex-direction: column; overflow: hidden; }
    .locator-panel.collapsed { width: 190px; bottom: auto; }
    .locator-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--border); background: #fff; }
    .locator-panel-body { padding: 12px 14px; overflow: auto; flex: 1; }
    .search-results { overflow: auto; }
    .search-item { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: #fff; padding: 9px 4px; border-bottom: 1px solid #f1f5f9; text-align: left; cursor: pointer; color: inherit; }
    .search-item:hover { background: #f8fbff; }
    .search-item b { display: block; font-size: 13px; }
    .search-item small { display: block; color: var(--muted); font-size: 11px; margin-top: 2px; }
    .search-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
    .route-head { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
    .route-head h2 { font-size: 24px; }
    .route-stops { display: flex; flex-direction: column; }
    .route-stop { padding: 9px 0; border-bottom: 1px solid #f1f5f9; }
    .route-stop:last-child { border-bottom: 0; }
    .route-stop-name { font-size: 13px; font-weight: 600; }
    .route-stop-times { display: flex; flex-direction: column; gap: 3px; margin-top: 4px; }
    .arrival { font-size: 12px; color: var(--text); }
    .arrival b { color: var(--primary); }
    .arrival.following { color: var(--muted); font-size: 11px; }
    .locator-not-found { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center; padding: 24px; }
    .spinner { width: 28px; height: 28px; border: 3px solid #dbe3ee; border-top-color: var(--primary); border-radius: 50%; animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (max-width: 700px) {
      .locator-panel { left: 8px; right: 8px; top: auto; bottom: 8px; width: auto; max-width: none; max-height: 42vh; }
      .locator-panel:not(.collapsed) { max-height: 55vh; }
      .locator-panel.collapsed { left: 8px; right: auto; width: 190px; bottom: 8px; }
      .locator-header { padding: 0 10px; }
      .locator-header .btn { padding: 5px 8px; }
      .locator-sub { display: none; }
    }
  `]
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
