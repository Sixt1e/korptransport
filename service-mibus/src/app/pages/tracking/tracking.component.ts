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
  templateUrl: './tracking.component.html',
  styleUrl: './tracking.component.css'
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
