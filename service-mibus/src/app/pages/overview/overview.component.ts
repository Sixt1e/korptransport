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
  templateUrl: './overview.component.html',
  styleUrl: './overview.component.css'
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
