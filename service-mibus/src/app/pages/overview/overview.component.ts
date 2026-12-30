import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { AuthService } from '../../core/auth.service';
import { ApiService } from '../../core/api.service';
import { ToastService } from '../../core/toast.service';
import { Dashboard } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-overview',
  standalone: true,
  imports: [RouterLink, DatePipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div>
        <h1>Обзор</h1>
        <p>Сводка по депо {{ auth.currentDepot()?.name }} на {{ dashboard()?.date | date:'dd.MM.yyyy' }}. Данные обновляются автоматически.</p>
      </div>
      <button class="btn btn-soft" type="button" (click)="load()">
        <app-icon name="refresh" /> Обновить
      </button>
    </div>

    @if (loading() && !dashboard()) {
      <div class="stat-grid">
        @for (i of [1,2,3,4]; track i) { <div class="stat-card"><div class="skeleton" style="height:64px"></div></div> }
      </div>
    } @else if (dashboard(); as d) {
      <div class="stat-grid fade-in">
        <a class="stat-card" routerLink="/stops" style="text-decoration:none;color:inherit">
          <div class="stat-label">Остановки</div>
          <div class="stat-value">{{ d.stops.total }}</div>
          <div class="stat-hint">Всего по депо</div>
        </a>
        @if (d.permissions.hasRoutes) {
          <a class="stat-card info" routerLink="/routes" style="text-decoration:none;color:inherit">
            <div class="stat-label">Маршруты</div>
            <div class="stat-value">{{ d.routes.total }}</div>
            <div class="stat-hint">{{ d.routes.schedulesTotal }} расписаний · выключено {{ d.routes.disabled }}</div>
          </a>
        }
        @if (d.permissions.hasTrips) {
          <a class="stat-card violet" routerLink="/trips" style="text-decoration:none;color:inherit">
            <div class="stat-label">Рейсы на сегодня</div>
            <div class="stat-value">{{ d.trips.remainingToday }}</div>
            <div class="stat-hint">активных сейчас: {{ d.trips.activeNow }}</div>
          </a>
        }
        @if (d.permissions.hasTracking) {
          <a class="stat-card ok" routerLink="/tracking" style="text-decoration:none;color:inherit">
            <div class="stat-label">В слежении</div>
            <div class="stat-value">{{ d.tracking.all }}</div>
            <div class="stat-hint">с отклонением: {{ d.tracking.late + d.tracking.ahead }}</div>
          </a>
        }
      </div>

      <div class="grid grid-2" style="margin-top:16px">
        <div class="card">
          <div class="card-header">
            <h2>Остановки по типам</h2>
            <a class="small" routerLink="/stops">Все остановки →</a>
          </div>
          <div class="card-body" style="padding-top:8px;padding-bottom:8px">
            @for (t of stopTypes(); track t.label) {
              <a class="type-row" [routerLink]="['/stops']" [queryParams]="{ type: t.link }">
                <span class="type-dot" [style.background]="t.color"></span>
                <span class="grow">{{ t.label }}</span>
                <span class="muted small">{{ percent(t.value, d.stops.total) }}%</span>
                <b>{{ t.value }}</b>
              </a>
            }
            <div class="type-row"><span class="type-dot" style="background:#94a3b8"></span><span class="grow">Без типа</span><b>{{ d.stops.none }}</b></div>
          </div>
        </div>

        @if (d.permissions.hasRoutes) {
          <div class="card">
            <div class="card-header">
              <h2>Маршруты</h2>
              <a class="small" routerLink="/routes">К списку →</a>
            </div>
            <div class="card-body">
              <div class="grid grid-2" style="gap:10px">
                @for (t of routeTypes(); track t.label) {
                  <a class="mini-stat" [routerLink]="['/routes']" [queryParams]="{ type: t.link }">
                    <span class="type-dot" [style.background]="t.color"></span>
                    <span class="grow muted small">{{ t.label }}</span>
                    <b>{{ t.value }}</b>
                  </a>
                }
              </div>
              <div class="divider"></div>
              <div class="grid grid-2" style="gap:10px">
                <div class="mini-stat"><span class="grow muted small">Всего расписаний</span><b>{{ d.routes.schedulesTotal }}</b></div>
                <div class="mini-stat"><span class="grow muted small">Без расписаний</span><b [style.color]="d.routes.withoutSchedules ? 'var(--danger)' : null">{{ d.routes.withoutSchedules }}</b></div>
                <div class="mini-stat"><span class="grow muted small">Выключено</span><b>{{ d.routes.disabled }}</b></div>
              </div>
            </div>
          </div>
        }

        @if (d.permissions.hasTrips) {
          <div class="card">
            <div class="card-header">
              <h2>Рейсы</h2>
              <a class="small" routerLink="/trips">Открыть рейсы →</a>
            </div>
            <div class="card-body">
              <div class="grid grid-2" style="gap:10px">
                <div class="mini-stat"><span class="grow muted small">Осталось на сегодня</span><b>{{ d.trips.remainingToday }}</b></div>
                <div class="mini-stat"><span class="grow muted small">Активные сейчас</span><b style="color:var(--success)">{{ d.trips.activeNow }}</b></div>
                <div class="mini-stat"><span class="grow muted small">Пересекающиеся</span><b [style.color]="d.trips.overlapping ? 'var(--warning)' : null">{{ d.trips.overlapping }}</b></div>
                <div class="mini-stat"><span class="grow muted small">Без объекта</span><b [style.color]="d.trips.noObject ? 'var(--danger)' : null">{{ d.trips.noObject }}</b></div>
              </div>
            </div>
          </div>
        }

        @if (d.permissions.hasTracking) {
          <div class="card">
            <div class="card-header">
              <h2>Слежение</h2>
              <a class="small" routerLink="/tracking">Открыть слежение →</a>
            </div>
            <div class="card-body">
              <div class="row" style="gap:22px;align-items:center">
                <div class="donut" [style.background]="donut()"></div>
                <div class="legend" style="flex-direction:column;gap:8px">
                  <span class="legend-item"><i class="dot-badge" style="background:#16a34a"></i> В графике <b>{{ d.tracking.ok }}</b></span>
                  <span class="legend-item"><i class="dot-badge" style="background:#dc2626"></i> С отставанием <b>{{ d.tracking.late }}</b></span>
                  <span class="legend-item"><i class="dot-badge" style="background:#2563eb"></i> С опережением <b>{{ d.tracking.ahead }}</b></span>
                  <span class="legend-item"><i class="dot-badge" style="background:#f59e0b"></i> Невыезд <b>{{ d.tracking.noShow }}</b></span>
                  <span class="legend-item"><i class="dot-badge" style="background:#94a3b8"></i> Без объекта <b>{{ d.tracking.noObject }}</b></span>
                </div>
              </div>
            </div>
          </div>
        }
      </div>

      <div class="card" style="margin-top:16px">
        <div class="card-body row between">
          <div class="row">
            <span class="dot-badge" style="background:var(--success)"></span>
            <span class="muted small">Источник телематики: симулятор GlonassSoft · обновлено {{ d.generatedAtUtc | date:'HH:mm:ss' }}</span>
          </div>
          <span class="badge badge-green">Online 2.0</span>
        </div>
      </div>
    }
  `,
  styles: [`
    .type-row { display: flex; align-items: center; gap: 10px; padding: 9px 2px; color: inherit; text-decoration: none; border-bottom: 1px solid #f1f5f9; }
    .type-row:last-child { border-bottom: 0; }
    .type-row:hover { background: #f8fbff; }
    .type-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: none; box-shadow: 0 0 0 3px rgba(148,163,184,.12); }
    .mini-stat { display: flex; align-items: center; gap: 8px; padding: 9px 10px; border: 1px solid #eef2f7; border-radius: 10px; color: inherit; text-decoration: none; background: #fbfcfe; }
    a.mini-stat:hover { border-color: #bfdbfe; background: #f4f8ff; }
  `]
})
export class OverviewComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly dashboard = signal<Dashboard | null>(null);
  readonly loading = signal(false);
  private timer?: ReturnType<typeof setInterval>;

  readonly stopTypes = computed(() => {
    const d = this.dashboard();
    if (!d) return [];
    return [
      { label: 'Автобусы', value: d.stops.bus, color: '#2563eb', link: 1 },
      { label: 'Троллейбусы', value: d.stops.trolleybus, color: '#7c3aed', link: 2 },
      { label: 'Трамваи', value: d.stops.tram, color: '#ea580c', link: 3 },
      { label: 'Маршрутные такси', value: d.stops.minibus, color: '#059669', link: 4 }
    ];
  });

  readonly routeTypes = computed(() => {
    const d = this.dashboard();
    if (!d) return [];
    return [
      { label: 'Автобусы', value: d.routes.bus, color: '#2563eb', link: 1 },
      { label: 'Троллейбусы', value: d.routes.trolleybus, color: '#7c3aed', link: 2 },
      { label: 'Трамваи', value: d.routes.tram, color: '#ea580c', link: 3 },
      { label: 'Маршрутные такси', value: d.routes.minibus, color: '#059669', link: 4 }
    ];
  });

  readonly donut = computed(() => {
    const t = this.dashboard()?.tracking;
    if (!t || t.all === 0) return 'conic-gradient(#e2e8f0 0deg 360deg)';
    const parts = [
      { value: t.late, color: '#dc2626' }, { value: t.ahead, color: '#2563eb' },
      { value: t.noShow, color: '#f59e0b' }, { value: t.noObject, color: '#94a3b8' },
      { value: t.ok, color: '#16a34a' }
    ];
    let acc = 0;
    const segments: string[] = [];
    for (const part of parts) {
      const start = acc / t.all * 360;
      acc += part.value;
      const end = acc / t.all * 360;
      if (end > start) segments.push(`${part.color} ${start.toFixed(2)}deg ${end.toFixed(2)}deg`);
    }
    return `conic-gradient(${segments.join(', ')})`;
  });

  constructor() {
    effect(() => {
      const depot = this.auth.currentDepot();
      if (depot) this.load(depot.id);
    });
  }

  ngOnInit() {
    this.timer = setInterval(() => {
      const depot = this.auth.currentDepot();
      if (depot) this.load(depot.id, true);
    }, 15000);
  }

  ngOnDestroy() { if (this.timer) clearInterval(this.timer); }

  load(depotId?: number, silent = false) {
    const id = depotId ?? this.auth.currentDepot()?.id;
    if (!id) return;
    if (!silent) this.loading.set(true);
    this.api.getDashboard(id).subscribe({
      next: data => { this.dashboard.set(data); this.loading.set(false); },
      error: err => { this.loading.set(false); if (!silent) this.toast.error(this.toast.fromError(err)); }
    });
  }

  percent(value: number, total: number): string {
    if (!total) return '0';
    return ((value / total) * 100).toFixed(0);
  }
}
