import {
  ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, signal
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { TripDetails, TripDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';

interface AssignOptions {
  objects: { id: string; name: string; groupId: string | null }[];
  groups: { id: string; name: string }[];
}

@Component({
  selector: 'app-trips',
  standalone: true,
  imports: [FormsModule, DatePipe, DecimalPipe, IconComponent, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trips.component.html',
  styleUrl: './trips.component.css'
})
export class TripsComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  readonly trips = signal<TripDto[]>([]);
  readonly loading = signal(false);
  readonly date = signal(this.todayString());
  readonly typeFilter = signal<number | null>(null);
  readonly search = signal('');
  readonly groupBy = signal('route');
  readonly filter = signal('all');
  readonly showCompleted = signal(false);

  readonly assignTrip = signal<TripDto | null>(null);
  readonly assignOptions = signal<AssignOptions | null>(null);
  readonly assignObjectId = signal<string | null>(null);
  readonly assignLoading = signal(false);
  readonly assignSaving = signal(false);
  readonly applyToSchedule = signal(false);
  readonly applyToRelease = signal(false);
  readonly details = signal<TripDetails | null>(null);

  private timer?: ReturnType<typeof setInterval>;

  readonly baseTrips = computed(() => {
    const list = this.trips();
    return this.showCompleted() ? list : list.filter(t => t.status !== 2);
  });
  readonly counts = computed(() => {
    const list = this.baseTrips();
    return {
      all: list.length,
      active: list.filter(t => t.status === 1).length,
      overlapping: list.filter(t => t.overlapping).length,
      noObject: list.filter(t => !t.objectId).length
    };
  });
  readonly filteredTrips = computed(() => {
    const f = this.filter();
    const list = this.baseTrips();
    if (f === 'active') return list.filter(t => t.status === 1);
    if (f === 'overlapping') return list.filter(t => t.overlapping);
    if (f === 'noobject') return list.filter(t => !t.objectId);
    return list;
  });
  readonly groups = computed(() => {
    const by = this.groupBy();
    const map = new Map<string, { key: string; title: string; items: TripDto[]; overlapping: number }>();
    for (const t of this.filteredTrips()) {
      let key: string;
      let title: string;
      if (by === 'object') {
        key = t.objectId ?? '__none__';
        title = t.objectName ?? 'Без объекта';
      } else if (by === 'release') {
        key = t.releaseId === null ? '__none__' : String(t.releaseId);
        title = t.releaseId === null ? 'Без выпуска' : `Выпуск #${t.releaseId}`;
      } else {
        key = String(t.routeId);
        title = `${t.routeNumber} — ${t.routeName}`;
      }
      let group = map.get(key);
      if (!group) { group = { key, title, items: [], overlapping: 0 }; map.set(key, group); }
      group.items.push(t);
      if (t.overlapping) group.overlapping++;
    }
    const list = [...map.values()];
    list.forEach(g => g.items.sort((a, b) => a.plannedStartUtc.localeCompare(b.plannedStartUtc)));
    return list.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  });

  constructor() {
    const queryFilter = this.route.snapshot.queryParamMap.get('filter');
    if (queryFilter) this.filter.set(queryFilter);
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const f = params.get('filter');
      if (f) this.filter.set(f);
    });
    effect(() => {
      const depot = this.auth.currentDepot();
      const day = this.date();
      const type = this.typeFilter();
      const text = this.search();
      if (depot) this.loadTrips(depot.id, day, type, text);
    });
  }

  ngOnInit() {
    this.timer = setInterval(() => {
      const depot = this.auth.currentDepot();
      if (depot) this.loadTrips(depot.id, this.date(), this.typeFilter(), this.search(), true);
    }, 15000);
  }

  ngOnDestroy() { if (this.timer) clearInterval(this.timer); }

  private todayString(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  loadTrips(depotId?: number, date?: string, type?: number | null, search?: string, silent = false) {
    const id = depotId ?? this.auth.currentDepot()?.id;
    if (!id) return;
    if (!silent) this.loading.set(true);
    this.api.listTrips(id, date ?? this.date(), this.groupBy(), undefined, type ?? this.typeFilter(), search ?? this.search()).subscribe({
      next: result => { this.trips.set(result.trips); this.loading.set(false); },
      error: err => { this.loading.set(false); if (!silent) this.toast.error(this.toast.fromError(err)); }
    });
  }

  setDate(value: string) { this.date.set(value); }
  setType(value: unknown) { this.typeFilter.set(value === null || value === undefined || value === '' ? null : Number(value)); }
  setShowCompleted(event: Event) { this.showCompleted.set((event.target as HTMLInputElement).checked); }

  statusLabel(status: number): string {
    return status === 0 ? 'Запланирован' : status === 1 ? 'Активен' : status === 2 ? 'Выполнен' : 'Отменён';
  }
  resultLabel(result: string | null): string {
    switch (result) {
      case 'ok': return 'Выполнен';
      case 'part': return 'Частично';
      case 'missed': return 'Пропущен';
      case 'early': return 'Опережение';
      default: return result ?? '';
    }
  }
  deviationLabel(value: number): string {
    return value > 0 ? `+${value.toFixed(1)} мин` : `${value.toFixed(1)} мин`;
  }
  eventLabel(tp: number): string {
    return tp === 1 ? 'Начало рейса' : tp === 32 ? 'Вход в геозону' : tp === 128 ? 'Выход из геозоны' : tp === 256 ? 'Пропуск остановки' : tp === 2048 ? 'Съезд с линии' : 'Событие';
  }

  openDetails(t: TripDto) {
    this.details.set(null);
    this.api.getTrip(t.id).subscribe({
      next: d => this.details.set(d),
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  openAssign(t: TripDto) {
    this.assignTrip.set(t);
    this.assignOptions.set(null);
    this.assignObjectId.set(t.objectId);
    this.assignLoading.set(true);
    this.applyToSchedule.set(false);
    this.applyToRelease.set(false);
    this.api.getRouteObjects(t.routeId).subscribe({
      next: data => {
        this.assignOptions.set({
          objects: data.availableObjects,
          groups: data.availableGroups
        });
        this.assignLoading.set(false);
      },
      error: err => { this.assignLoading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  assignObject(objectId: string | null) {
    const trip = this.assignTrip();
    if (!trip || this.assignSaving()) return;
    this.assignSaving.set(true);
    this.api.setTripObject(trip.id, objectId).subscribe({
      next: () => {
        const afterAssign = () => {
          this.assignSaving.set(false);
          this.assignTrip.set(null);
          this.toast.success('Объект рейса обновлён');
          this.loadTrips();
        };
        if (this.applyToSchedule() && trip.scheduleId) {
          this.api.setScheduleObject(trip.scheduleId, objectId).subscribe({
            next: () => afterAssign(),
            error: err => { this.assignSaving.set(false); this.toast.error(this.toast.fromError(err)); }
          });
        } else if (this.applyToRelease() && trip.releaseId) {
          this.api.assignReleaseObject(trip.releaseId, objectId).subscribe({
            next: () => afterAssign(),
            error: err => { this.assignSaving.set(false); this.toast.error(this.toast.fromError(err)); }
          });
        } else {
          afterAssign();
        }
      },
      error: err => { this.assignSaving.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  setApplyToSchedule(event: Event) { this.applyToSchedule.set((event.target as HTMLInputElement).checked); this.applyToRelease.set(false); }
  setApplyToRelease(event: Event) { this.applyToRelease.set((event.target as HTMLInputElement).checked); this.applyToSchedule.set(false); }

  cancelTrip(t: TripDto) {
    if (!window.confirm(`Отменить рейс ${t.routeNumber}?`)) return;
    this.api.cancelTrip(t.id).subscribe({
      next: () => { this.toast.success('Рейс отменён'); this.loadTrips(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  restoreTrip(t: TripDto) {
    this.api.restoreTrip(t.id).subscribe({
      next: () => { this.toast.success('Рейс восстановлен'); this.loadTrips(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
}
