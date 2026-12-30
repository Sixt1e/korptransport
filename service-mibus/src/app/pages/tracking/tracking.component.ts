import {
  ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, signal, viewChild
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HubConnection, HubConnectionBuilder } from '@microsoft/signalr';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { TokenStore } from '../../core/token-store';
import { environment } from '../../environments/environment';
import { LiveTrip, TrackingSummary, TripDto, TripEvent, TripStop } from '../../core/models';
import { MapComponent, MapLine, MapStop, MapVehicle } from '../../shared/map.component';
import { IconComponent } from '../../shared/icon.component';

interface TrackingTripDetails {
  trip: TripDto;
  stops: TripStop[];
  events: TripEvent[];
  position: { lastLat: number; lastLon: number; lastSpeed: number | null; lastSeenAtUtc: string } | null;
  deviationMinutes: number;
  staleMinutes: number;
}

interface SignalUpdate {
  tripId: number; depotId: number; objectId: string; lat: number; lon: number; speed: number; course: number;
  timestamp: string; status: number; deviation: number | null; result: string | null;
  visited: number; total: number; skipped: number;
}

@Component({
  selector: 'app-tracking',
  standalone: true,
  imports: [DatePipe, RouterLink, MapComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div>
        <h1>Слежение</h1>
        <p>Активные рейсы, отклонения от расписания и линейная схема. Данные обновляются автоматически; источник — симулятор GlonassSoft.</p>
      </div>
      <div class="row">
        <a class="btn btn-soft" routerLink="/settings"><app-icon name="settings" /> Настройки слежения</a>
      </div>
    </div>

    <div class="tracking-layout">
      <div class="card">
        <div class="card-header" style="align-items:flex-start">
          <div>
            <h2>Текущие рейсы</h2>
            <div class="tiny muted" style="margin-top:3px">порог отклонения: {{ threshold() }} мин · неактуальность: {{ staleMinutes() }} мин</div>
          </div>
          <span class="badge badge-green" style="gap:6px"><i class="dot-badge" style="background:#16a34a"></i> LIVE</span>
        </div>
        <div style="padding:12px 14px;border-bottom:1px solid var(--border)">
          <div class="tracking-summary">
            <div class="summary-item"><span class="summary-value">{{ summary().all }}</span><span class="summary-label">Все</span></div>
            <div class="summary-item ok"><span class="summary-value">{{ summary().ok }}</span><span class="summary-label">В графике</span></div>
            <div class="summary-item late"><span class="summary-value">{{ summary().late }}</span><span class="summary-label">Отстают</span></div>
            <div class="summary-item ahead"><span class="summary-value">{{ summary().ahead }}</span><span class="summary-label">Опережают</span></div>
            <div class="summary-item warn"><span class="summary-value">{{ summary().noShow }}</span><span class="summary-label">Невыезд</span></div>
            <div class="summary-item muted"><span class="summary-value">{{ summary().noObject }}</span><span class="summary-label">Без объекта</span></div>
          </div>
        </div>
        <div style="padding:10px 14px;border-bottom:1px solid var(--border)">
          <div class="pill-tabs" style="width:100%;overflow:auto">
            @for (f of statusFilters; track f.value) {
              <button type="button" class="pill-tab" [class.active]="statusFilter() === f.value" (click)="statusFilter.set(f.value)">{{ f.label }}</button>
            }
          </div>
        </div>
        <div class="scroll" style="max-height:calc(100vh - 390px);min-height:260px">
          @if (loading() && live().length === 0) {
            <div class="empty">Загружаем рейсы…</div>
          } @else if (filteredLive().length === 0) {
            <div class="empty">Активных рейсов нет</div>
          } @else {
            @for (item of filteredLive(); track item.trip.id) {
              <div class="list-item" [class.active]="selectedTripId() === item.trip.id" (click)="selectTrip(item)">
                <div class="row between" style="align-items:flex-start">
                  <div class="row">
                    <span class="badge" [style.background]="typeColor(item.trip.transportType) + '18'" [style.color]="typeColor(item.trip.transportType)">{{ item.trip.routeNumber }}</span>
                    <div>
                      <div class="list-item-title">{{ item.trip.objectName || 'Без объекта' }}</div>
                      <div class="list-item-sub">{{ item.trip.routeName }}</div>
                    </div>
                  </div>
                  <span class="badge" [class.badge-green]="item.trackingStatus === 'ok'" [class.badge-red]="item.trackingStatus === 'late'" [class.badge-blue]="item.trackingStatus === 'ahead'" [class.badge-amber]="item.trackingStatus === 'noshow'" [class.badge-slate]="item.trackingStatus === 'noobject'">{{ statusLabel(item.trackingStatus) }}</span>
                </div>
                <div class="row" style="margin-top:8px">
                  <span class="small muted">Посещено {{ item.trip.visitedCount }} / {{ item.trip.stopsCount }}</span>
                  <div class="progress grow"><span [style.width.%]="item.trip.stopsCount ? (item.trip.visitedCount / item.trip.stopsCount) * 100 : 0"></span></div>
                  @if (item.trip.deviationMinutes !== null) {
                    <span class="small" [class.late]="item.trip.deviationMinutes > 0" [class.ahead]="item.trip.deviationMinutes < 0">{{ deviationText(item.trip.deviationMinutes) }}</span>
                  }
                </div>
                <div class="row between" style="margin-top:6px">
                  <span class="tiny muted">@if (item.nextStopName) { Следующая: {{ item.nextStopName }} }</span>
                  @if (item.isStale) { <span class="badge badge-red">Нет данных</span> }
                </div>
              </div>
            }
          }
        </div>
      </div>

      <div class="stack" style="gap:16px">
        <div class="map-wrap" style="height:390px">
          <app-map [stops]="selectedMapStops()" [lines]="selectedLines()" [vehicles]="mapVehicles()" [autoFit]="true" />
        </div>

        @if (selectedDetails(); as d) {
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Линейная схема · рейс {{ d.trip.routeNumber }}</h2>
                <div class="small muted">{{ d.trip.routeName }} · {{ d.trip.objectName || 'Без объекта' }} · {{ d.trip.plannedStartUtc | date:'HH:mm' }}–{{ d.trip.plannedEndUtc | date:'HH:mm' }}</div>
              </div>
              <div class="row">
                <span class="badge" [class.badge-green]="d.trip.status === 1" [class.badge-blue]="d.trip.status === 0" [class.badge-slate]="d.trip.status === 2" [class.badge-red]="d.trip.status === 3">{{ tripStatusLabel(d.trip.status) }}</span>
                @if (d.trip.deviationMinutes !== null) { <span class="badge" [class.badge-red]="d.trip.deviationMinutes > 0" [class.badge-blue]="d.trip.deviationMinutes < 0">{{ deviationText(d.trip.deviationMinutes) }}</span> }
              </div>
            </div>
            <div class="card-body" style="padding:12px 16px">
              <div style="max-height:240px;overflow:auto">
                @for (s of d.stops; track s.id) {
                  <div class="scheme-row">
                    <div class="scheme-marker" [class.done]="s.status === 'visited'" [class.skipped]="s.status === 'skipped'">{{ s.position + 1 }}</div>
                    <div class="grow">
                      <div class="row between">
                        <b class="small">{{ s.stopName }}</b>
                        <span class="small muted">план {{ s.plannedUtc ? (s.plannedUtc | date:'HH:mm') : '—' }} @if (s.actualEntryUtc) { · факт {{ s.actualEntryUtc | date:'HH:mm' }} }</span>
                      </div>
                      <div class="row" style="margin-top:3px">
                        @if (s.status === 'visited') { <span class="badge badge-green">Посещена</span> }
                        @else if (s.status === 'skipped') { <span class="badge badge-red">Пропущена</span> }
                        @else if (s.status === 'pending') { <span class="badge badge-slate">Ожидается</span> }
                        @else { <span class="badge badge-slate">{{ s.status }}</span> }
                        @if (s.deviationMinutes !== null) { <span class="small" [class.late]="s.deviationMinutes > 0" [class.ahead]="s.deviationMinutes < 0">{{ deviationText(s.deviationMinutes) }}</span> }
                      </div>
                    </div>
                  </div>
                }
              </div>
              @if (d.events.length > 0) {
                <div class="divider"></div>
                <div class="timeline" style="max-height:150px;overflow:auto">
                  @for (e of d.events; track e.id) {
                    <div class="timeline-item">
                      <div class="small">{{ eventLabel(e.tp) }} @if (e.stopName) { · {{ e.stopName }} }</div>
                      <div class="tiny muted">{{ e.timestampUtc | date:'HH:mm:ss' }}</div>
                    </div>
                  }
                </div>
              }
            </div>
          </div>
        } @else {
          <div class="card"><div class="empty">Выберите рейс в списке, чтобы увидеть линейную схему</div></div>
        }
      </div>
    </div>
  `,
  styles: [`
    .tracking-layout { display: grid; grid-template-columns: 430px minmax(0, 1fr); gap: 18px; align-items: start; }
    .tracking-summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .summary-item { border: 1px solid #eef2f7; border-radius: 10px; padding: 7px 8px; background: #fbfcfe; display: flex; flex-direction: column; gap: 2px; }
    .summary-value { font-weight: 800; font-size: 18px; line-height: 1.1; }
    .summary-label { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
    .summary-item.ok .summary-value { color: #15803d; }
    .summary-item.late .summary-value { color: #dc2626; }
    .summary-item.ahead .summary-value { color: #2563eb; }
    .summary-item.warn .summary-value { color: #d97706; }
    .scheme-row { display: flex; align-items: flex-start; gap: 10px; padding: 8px 0; border-bottom: 1px solid #f1f5f9; }
    .scheme-row:last-child { border-bottom: 0; }
    .scheme-marker { width: 24px; height: 24px; border-radius: 50%; background: #e2e8f0; color: #475569; display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; }
    .scheme-marker.done { background: #dcfce7; color: #15803d; }
    .scheme-marker.skipped { background: #fee2e2; color: #b91c1c; }
    .late { color: var(--danger); font-weight: 700; }
    .ahead { color: var(--primary); font-weight: 700; }
    @media (max-width: 1100px) { .tracking-layout { grid-template-columns: 1fr; } }
  `]
})
export class TrackingComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly tokens = inject(TokenStore);
  private readonly map = viewChild(MapComponent);

  readonly loading = signal(false);
  readonly live = signal<LiveTrip[]>([]);
  readonly summary = signal<TrackingSummary>({ all: 0, late: 0, ahead: 0, noShow: 0, noObject: 0, ok: 0 });
  readonly threshold = signal(5);
  readonly staleMinutes = signal(10);
  readonly statusFilter = signal('all');
  readonly selectedTripId = signal<number | null>(null);
  readonly selectedDetails = signal<TrackingTripDetails | null>(null);

  readonly statusFilters = [
    { value: 'all', label: 'Все' }, { value: 'ok', label: 'В графике' }, { value: 'late', label: 'Отстают' },
    { value: 'ahead', label: 'Опережают' }, { value: 'noshow', label: 'Невыезд' }, { value: 'noobject', label: 'Без объекта' }
  ];

  private hub: HubConnection | null = null;
  private hubDepotId: number | null = null;
  private timer?: ReturnType<typeof setInterval>;
  private fitted = false;

  readonly filteredLive = computed(() => {
    const f = this.statusFilter();
    return this.live().filter(x => f === 'all' || x.trackingStatus === f);
  });
  readonly mapVehicles = computed<MapVehicle[]>(() => this.live().filter(x => !x.isStale && x.lastLat !== null && x.lastLon !== null)
    .map(x => ({
      objectId: x.trip.objectId!, name: x.trip.objectName ?? 'ТС', lat: x.lastLat!, lon: x.lastLon!,
      routeNumber: x.trip.routeNumber, transportType: x.trip.transportType
    })));
  readonly selectedMapStops = computed<MapStop[]>(() => {
    const d = this.selectedDetails();
    if (!d) return [];
    return d.stops.filter(s => s.lat !== 0 || s.lon !== 0).map(s => ({
      id: s.stopId, name: s.stopName, lat: s.lat, lon: s.lon, typesMask: 1
    }));
  });
  readonly selectedLines = computed<MapLine[]>(() => {
    const d = this.selectedDetails();
    if (!d) return [];
    return [{ points: d.stops.filter(s => s.lat !== 0 || s.lon !== 0).map(s => ({ lat: s.lat, lon: s.lon })), color: '#2563eb', weight: 4, dashed: true }];
  });

  constructor() {
    effect(() => {
      const depot = this.auth.currentDepot();
      if (depot) void this.activateDepot(depot.id);
    });
    this.timer = setInterval(() => {
      const depot = this.auth.currentDepot();
      if (depot) this.loadLive(depot.id, true);
      if (this.selectedTripId() !== null) this.loadSelected(this.selectedTripId()!, true);
    }, 5000);
  }

  ngOnDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.hub) { void this.hub.stop(); this.hub = null; }
  }

  private async activateDepot(depotId: number) {
    this.loadLive(depotId, false);
    await this.ensureHub();
    if (this.hub) {
      try {
        if (this.hubDepotId !== null && this.hubDepotId !== depotId) await this.hub.invoke('UnsubscribeFromDepot', this.hubDepotId);
        await this.hub.invoke('SubscribeToDepot', depotId);
        this.hubDepotId = depotId;
      } catch { /* polling fallback */ }
    }
  }

  private async ensureHub() {
    if (this.hub) return;
    const connection = new HubConnectionBuilder()
      .withUrl(`${environment.hubBase}/hubs/tracking`, { accessTokenFactory: () => this.tokens.access() ?? '' })
      .withAutomaticReconnect()
      .build();
    connection.on('TripUpdate', (update: SignalUpdate) => this.onSignalUpdate(update));
    try {
      await connection.start();
      this.hub = connection;
    } catch {
      this.hub = null;
    }
  }

  private onSignalUpdate(update: SignalUpdate) {
    this.live.update(list => list.map(item => {
      if (item.trip.id !== update.tripId) return item;
      return {
        ...item,
        trip: { ...item.trip, status: update.status, deviationMinutes: update.deviation, visitedCount: update.visited, result: update.result ?? item.trip.result },
        lastLat: update.lat, lastLon: update.lon, lastSpeed: update.speed, lastSeenAtUtc: update.timestamp
      };
    }));
  }

  loadLive(depotId: number, silent: boolean) {
    if (!silent) this.loading.set(true);
    this.api.getTrackingLive(depotId).subscribe({
      next: data => {
        this.live.set(data.live);
        this.summary.set(data.summary);
        this.threshold.set(data.deviationThresholdMinutes);
        this.staleMinutes.set(data.staleMinutes);
        this.loading.set(false);
        if (!this.fitted) {
          this.fitted = true;
          setTimeout(() => this.map()?.fit(), 120);
        }
      },
      error: err => {
        this.loading.set(false);
        if (!silent) this.toast.error(this.toast.fromError(err));
      }
    });
  }

  selectTrip(item: LiveTrip) {
    this.selectedTripId.set(item.trip.id);
    this.loadSelected(item.trip.id, false);
    if (item.lastLat !== null && item.lastLon !== null) this.map()?.focusOn(item.lastLat, item.lastLon, 15);
  }

  loadSelected(id: number, silent: boolean) {
    this.api.getTrackingTrip(id).subscribe({
      next: details => { if (this.selectedTripId() === id) this.selectedDetails.set(details); },
      error: err => { if (!silent) this.toast.error(this.toast.fromError(err)); }
    });
  }

  statusLabel(status: string): string {
    switch (status) {
      case 'ok': return 'В графике';
      case 'late': return 'Отставание';
      case 'ahead': return 'Опережение';
      case 'noshow': return 'Невыезд';
      case 'noobject': return 'Без объекта';
      default: return status;
    }
  }
  tripStatusLabel(status: number): string {
    return status === 0 ? 'Запланирован' : status === 1 ? 'Активен' : status === 2 ? 'Выполнен' : 'Отменён';
  }
  deviationText(value: number): string {
    return value > 0 ? `+${value.toFixed(1)} мин` : `${value.toFixed(1)} мин`;
  }
  eventLabel(tp: number): string {
    return tp === 1 ? 'Начало рейса' : tp === 32 ? 'Вход в геозону' : tp === 128 ? 'Выход из геозоны' : tp === 256 ? 'Пропуск остановки' : tp === 2048 ? 'Съезд с линии' : 'Событие';
  }
  typeColor(type: number): string {
    return type === 2 ? '#7c3aed' : type === 3 ? '#ea580c' : type === 4 ? '#059669' : '#2563eb';
  }
}
