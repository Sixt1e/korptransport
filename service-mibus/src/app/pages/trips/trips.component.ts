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
  template: `
    <div class="page-head">
      <div>
        <h1>Рейсы</h1>
        <p>Рейс = маршрут + расписание + объект + дата. Манипуляции доступны на ближайшие 7 дней.</p>
      </div>
      <div class="row">
        <button class="btn btn-soft" type="button" (click)="loadTrips()"><app-icon name="refresh" /> Обновить</button>
      </div>
    </div>

    <div class="toolbar">
      <input type="date" class="input input-sm" style="width:auto" [ngModel]="date()" (ngModelChange)="setDate($event)" />
      <select class="select input-sm" style="width:auto" [ngModel]="typeFilter()" (ngModelChange)="setType($event)">
        <option [ngValue]="null">Все типы</option>
        <option [ngValue]="1">Автобусы</option>
        <option [ngValue]="2">Троллейбусы</option>
        <option [ngValue]="3">Трамваи</option>
        <option [ngValue]="4">Маршрутные такси</option>
      </select>
      <select class="select input-sm" style="width:auto" [ngModel]="groupBy()" (ngModelChange)="groupBy.set($event)">
        <option value="route">Группировка: маршруты</option>
        <option value="object">Группировка: объекты</option>
        <option value="release">Группировка: выпуски</option>
      </select>
      <div class="search">
        <input class="input" placeholder="Поиск по маршруту или объекту" [ngModel]="search()" (ngModelChange)="search.set($event)" />
      </div>
      <label class="checkbox"><input type="checkbox" [checked]="showCompleted()" (change)="setShowCompleted($event)" /> Показать выполненные</label>
    </div>

    <div class="pill-tabs" style="margin-bottom:16px">
      <button type="button" class="pill-tab" [class.active]="filter() === 'all'" (click)="filter.set('all')">Все <span class="badge badge-slate">{{ counts().all }}</span></button>
      <button type="button" class="pill-tab" [class.active]="filter() === 'active'" (click)="filter.set('active')">Активные <span class="badge badge-green">{{ counts().active }}</span></button>
      <button type="button" class="pill-tab" [class.active]="filter() === 'overlapping'" (click)="filter.set('overlapping')">Пересекающиеся <span class="badge badge-amber">{{ counts().overlapping }}</span></button>
      <button type="button" class="pill-tab" [class.active]="filter() === 'noobject'" (click)="filter.set('noobject')">Без объекта <span class="badge badge-red">{{ counts().noObject }}</span></button>
    </div>

    @if (loading()) {
      <div class="card"><div class="empty">Загружаем рейсы…</div></div>
    } @else if (groups().length === 0) {
      <div class="card"><div class="empty">Рейсов не найдено</div></div>
    } @else {
      <div class="stack" style="gap:16px">
        @for (g of groups(); track g.key) {
          <div class="card">
            <div class="card-header">
              <div class="row">
                <h2>{{ g.title }}</h2>
                <span class="badge badge-blue">{{ g.items.length }} рейсов</span>
                @if (g.overlapping > 0) { <span class="badge badge-amber">пересечений: {{ g.overlapping }}</span> }
              </div>
            </div>
            <div class="card-body" style="padding:10px">
              <div class="grid grid-3" style="gap:10px">
                @for (t of g.items; track t.id) {
                  <div class="trip-card" [class.cancelled]="t.status === 3" (click)="openDetails(t)">
                    <div class="row between">
                      <div class="row">
                        <span class="strong">Рейс {{ t.routeNumber }}</span>
                        <span class="badge" [class.badge-green]="t.status === 1" [class.badge-blue]="t.status === 0" [class.badge-slate]="t.status === 2" [class.badge-red]="t.status === 3">{{ statusLabel(t.status) }}</span>
                      </div>
                      <span class="tiny muted">{{ t.plannedStartUtc | date:'HH:mm' }}–{{ t.plannedEndUtc | date:'HH:mm' }}</span>
                    </div>
                    <div class="small muted" style="margin-top:4px">{{ t.routeName }}</div>
                    <div class="row" style="margin-top:8px">
                      @if (t.objectId) {
                        <span class="chip" style="background:var(--primary-soft);color:var(--primary-dark)">{{ t.objectName }}</span>
                      } @else {
                        <span class="badge badge-red">Без объекта</span>
                      }
                      @if (t.overlapping) { <span class="badge badge-amber">Пересечение</span> }
                      @if (t.result) { <span class="badge" [class.badge-green]="t.result === 'ok'" [class.badge-amber]="t.result === 'part'" [class.badge-red]="t.result === 'missed'" [class.badge-blue]="t.result === 'early'">{{ resultLabel(t.result) }}</span> }
                      @if (t.isPart) { <span class="badge badge-violet">Часть</span> }
                    </div>
                    <div class="row" style="margin-top:9px">
                      <span class="small muted">Посещено {{ t.visitedCount }} / {{ t.stopsCount }}</span>
                      <div class="progress grow"><span [style.width.%]="t.stopsCount ? (t.visitedCount / t.stopsCount) * 100 : 0"></span></div>
                      @if (t.deviationMinutes !== null) { <span class="small" [class.late]="t.deviationMinutes > 0">{{ deviationLabel(t.deviationMinutes) }}</span> }
                    </div>
                    <div class="row" style="margin-top:10px" (click)="$event.stopPropagation()">
                      <button class="btn btn-sm" type="button" (click)="openAssign(t)">{{ t.objectId ? 'Заменить объект' : 'Назначить объект' }}</button>
                      @if (t.status !== 3 && t.status !== 2) {
                        <button class="btn btn-sm btn-danger" type="button" (click)="cancelTrip(t)">Отменить</button>
                      }
                      @if (t.status === 3) {
                        <button class="btn btn-sm" type="button" (click)="restoreTrip(t)">Восстановить</button>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>
          </div>
        }
      </div>
    }

    @if (assignTrip(); as t) {
      <app-modal [title]="'Объект рейса ' + t.routeNumber" (closed)="assignTrip.set(null)">
        <p class="muted small">Рейс {{ t.routeNumber }} · {{ t.routeName }} · {{ t.plannedStartUtc | date:'dd.MM HH:mm' }}. Порядок: привязанные объекты, затем полный список.</p>
        @if (assignLoading()) { <div class="empty">Загружаем объекты…</div> } @else {
          <div style="max-height:330px;overflow:auto;border:1px solid var(--border);border-radius:10px">
            <label class="kml-row"><input type="radio" name="assign-object" [checked]="assignObjectId() === null" (change)="assignObjectId.set(null)" /> <span>Без объекта</span></label>
            @for (o of assignOptions()?.objects ?? []; track o.id) {
              <label class="kml-row"><input type="radio" name="assign-object" [checked]="assignObjectId() === o.id" (change)="assignObjectId.set(o.id)" /> <span class="grow">{{ o.name }}</span><span class="tiny muted">{{ o.id }}</span></label>
            }
            @for (g of assignOptions()?.groups ?? []; track g.id) {
              <label class="kml-row"><input type="radio" name="assign-object" [checked]="assignObjectId() === g.id" (change)="assignObjectId.set(g.id)" /> <span class="grow">{{ g.name }}</span><span class="tiny muted">группа</span></label>
            }
          </div>
          <div class="stack" style="margin-top:10px;gap:6px">
            @if (t.scheduleId) { <label class="checkbox"><input type="checkbox" [checked]="applyToSchedule()" (change)="setApplyToSchedule($event)" /> Закрепить объект за расписанием (длительное назначение)</label> }
            @if (t.releaseId) { <label class="checkbox"><input type="checkbox" [checked]="applyToRelease()" (change)="setApplyToRelease($event)" /> Назначить на весь выпуск</label> }
          </div>
        }
        <div modal-foot>
          <button class="btn btn-ghost" type="button" (click)="assignTrip.set(null)">Отмена</button>
          <button class="btn btn-danger" type="button" (click)="assignObject(null)">Снять объект</button>
          <button class="btn btn-primary" type="button" [disabled]="assignLoading() || assignSaving()" (click)="assignObject(assignObjectId())">{{ assignSaving() ? 'Назначаем…' : 'Применить' }}</button>
        </div>
      </app-modal>
    }

    @if (details(); as d) {
      <app-modal [title]="'Рейс ' + d.trip.routeNumber + ' · ' + d.trip.routeName" [wide]="true" (closed)="details.set(null)">
        <div class="row between" style="margin-bottom:12px">
          <div class="row">
            <span class="badge" [class.badge-green]="d.trip.status === 1" [class.badge-blue]="d.trip.status === 0" [class.badge-slate]="d.trip.status === 2" [class.badge-red]="d.trip.status === 3">{{ statusLabel(d.trip.status) }}</span>
            @if (d.trip.objectId) { <span class="chip">{{ d.trip.objectName }}</span> } @else { <span class="badge badge-red">Без объекта</span> }
            @if (d.trip.result) { <span class="badge badge-slate">{{ resultLabel(d.trip.result) }}</span> }
          </div>
          <span class="small muted">{{ d.trip.plannedStartUtc | date:'dd.MM.yyyy HH:mm' }} – {{ d.trip.plannedEndUtc | date:'HH:mm' }}</span>
        </div>
        <div class="table-wrap" style="max-height:260px">
          <table class="table">
            <thead><tr><th>Остановка</th><th>План</th><th>Факт</th><th>Отклонение</th><th>Статус</th></tr></thead>
            <tbody>
              @for (s of d.stops; track s.id) {
                <tr>
                  <td><span class="muted tiny">{{ s.position + 1 }}</span> {{ s.stopName }}</td>
                  <td>{{ s.plannedUtc | date:'HH:mm' }}</td>
                  <td>{{ s.actualEntryUtc ? (s.actualEntryUtc | date:'HH:mm') : '—' }}</td>
                  <td>@if (s.deviationMinutes !== null) { <span [class.late]="s.deviationMinutes > 0">{{ s.deviationMinutes | number:'1.0-1' }} мин</span> } @else { — }</td>
                  <td><span class="badge" [class.badge-green]="s.status === 'visited'" [class.badge-amber]="s.status === 'skipped'" [class.badge-slate]="s.status === 'pending'">{{ s.status === 'visited' ? 'Посещена' : s.status === 'skipped' ? 'Пропущена' : 'Ожидается' }}</span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (d.events.length > 0) {
          <div class="divider"></div>
          <div class="timeline" style="max-height:200px;overflow:auto">
            @for (e of d.events; track e.id) {
              <div class="timeline-item">
                <div class="small"><b>{{ eventLabel(e.tp) }}</b> @if (e.stopName) { · {{ e.stopName }} }</div>
                <div class="tiny muted">{{ e.timestampUtc | date:'dd.MM.yyyy HH:mm:ss' }} · {{ e.message }}</div>
              </div>
            }
          </div>
        }
        <div modal-foot>
          <button class="btn btn-ghost" type="button" (click)="details.set(null)">Закрыть</button>
        </div>
      </app-modal>
    }
  `,
  styles: [`
    .trip-card { border: 1px solid #e8eef7; border-radius: 12px; padding: 12px; cursor: pointer; background: #fff; transition: all .15s; }
    .trip-card:hover { border-color: #bfdbfe; box-shadow: 0 8px 22px rgba(37,99,235,.08); }
    .trip-card.cancelled { opacity: .62; background: #fafafa; }
    .late { color: var(--danger); font-weight: 700; }
    .progress { min-width: 60px; }
  `]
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
