import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import {
  ComplexRoute, ReportDetailedResponse, ReportMapData, ReportResponse, RouteGroup, RouteListItem
} from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';
import { LatLon, MapComponent, MapLine, MapStop } from '../../shared/map.component';

type ReportType = 'base' | 'detailed' | 'complex' | 'routeGroup' | 'objectGroup';

interface ObjectRef { id: string; name: string; groupId: string | null; groupName: string | null; }

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [FormsModule, DecimalPipe, DatePipe, IconComponent, ModalComponent, MapComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div>
        <h1>Отчёты</h1>
        <p>Базовые и детализированные отчёты о выполнении рейсов, отклонениях и треках. Экспорт в CSV и XLSX.</p>
      </div>
    </div>

    <div class="card card-pad" style="margin-bottom:16px">
      <div class="row" style="margin-bottom:12px">
        <div class="label">Тип отчёта</div>
        <div class="pill-tabs">
          <button type="button" class="pill-tab" [class.active]="reportType() === 'base'" (click)="reportType.set('base')">Базовый</button>
          <button type="button" class="pill-tab" [class.active]="reportType() === 'detailed'" (click)="reportType.set('detailed')">Детализированный</button>
          <button type="button" class="pill-tab" [class.active]="reportType() === 'complex'" (click)="reportType.set('complex')">Комплексный маршрут</button>
          <button type="button" class="pill-tab" [class.active]="reportType() === 'routeGroup'" (click)="reportType.set('routeGroup')">Группа маршрутов</button>
          <button type="button" class="pill-tab" [class.active]="reportType() === 'objectGroup'" (click)="reportType.set('objectGroup')">Группа объектов</button>
        </div>
      </div>

      <div class="form-row">
        <div class="field"><label class="label">С</label><input class="input" type="date" [ngModel]="from()" (ngModelChange)="from.set($event)" /></div>
        <div class="field"><label class="label">По</label><input class="input" type="date" [ngModel]="to()" (ngModelChange)="to.set($event)" /></div>
        @if (reportType() === 'base' || reportType() === 'detailed') {
          <div class="field"><label class="label">Маршрут</label>
            <select class="select" [ngModel]="routeFilter()" (ngModelChange)="routeFilter.set($event)">
              <option [ngValue]="null">Все маршруты</option>
              @for (r of routes(); track r.id) { <option [ngValue]="r.id">{{ r.number }} — {{ r.name }}</option> }
            </select>
          </div>
          <div class="field"><label class="label">Объект</label>
            <select class="select" [ngModel]="objectFilter()" (ngModelChange)="objectFilter.set($event)">
              <option [ngValue]="null">Все объекты</option>
              @for (o of objects(); track o.id) { <option [ngValue]="o.id">{{ o.name }}</option> }
            </select>
          </div>
        }
        @if (reportType() === 'complex') {
          <div class="field"><label class="label">Комплексный маршрут</label>
            <select class="select" [ngModel]="complexKey()" (ngModelChange)="complexKey.set($event)">
              <option value="">Выберите маршрут</option>
              @for (c of complexRoutes(); track c.number + '-' + c.transportType) {
                <option [value]="c.number + '|' + c.transportType">{{ c.number }} · {{ typeLabel(c.transportType) }}</option>
              }
            </select>
          </div>
        }
        @if (reportType() === 'routeGroup') {
          <div class="field"><label class="label">Группа маршрутов</label>
            <select class="select" [ngModel]="routeGroupFilter()" (ngModelChange)="routeGroupFilter.set($event)">
              <option [ngValue]="null">Выберите группу</option>
              @for (g of routeGroups(); track g.id) { <option [ngValue]="g.id">{{ g.name }} ({{ g.routes.length }})</option> }
            </select>
          </div>
        }
        @if (reportType() === 'objectGroup') {
          <div class="field"><label class="label">Группа объектов</label>
            <select class="select" [ngModel]="objectGroupFilter()" (ngModelChange)="objectGroupFilter.set($event)">
              <option value="">Выберите группу</option>
              @for (g of objectGroups(); track g.id) { <option [value]="g.id">{{ g.name }}</option> }
            </select>
          </div>
        }
        @if (reportType() === 'base' || reportType() === 'detailed') {
          <div class="field"><label class="label">Поиск</label><input class="input" placeholder="Маршрут или объект" [ngModel]="search()" (ngModelChange)="search.set($event)" (keyup.enter)="loadReport(true)" /></div>
        }
      </div>

      <div class="row" style="margin-top:6px">
        <button class="btn btn-primary" type="button" (click)="loadReport(true)"><app-icon name="search" /> Построить отчёт</button>
        <div class="grow"></div>
        <select class="select input-sm" style="width:auto" [ngModel]="exportFormat()" (ngModelChange)="exportFormat.set($event)">
          <option value="xlsx">XLSX</option><option value="csv">CSV</option>
        </select>
        <button class="btn" type="button" [disabled]="exporting()" (click)="exportReport()"><app-icon name="reports" /> Экспорт {{ exportFormat().toUpperCase() }}</button>
      </div>
    </div>

    @if (needsSelection()) {
      <div class="card"><div class="empty">Выберите {{ reportType() === 'complex' ? 'комплексный маршрут' : reportType() === 'routeGroup' ? 'группу маршрутов' : 'группу объектов' }}, чтобы построить отчёт.</div></div>
    } @else if (reportLoading()) {
      <div class="card"><div class="empty">Строим отчёт…</div></div>
    } @else if (report(); as r) {
      <div class="stat-grid" style="margin-bottom:16px">
        <div class="stat-card"><div class="stat-label">Рейсов</div><div class="stat-value">{{ r.totals.trips }}</div><div class="stat-hint">выполнено {{ r.totals.completed }}</div></div>
        <div class="stat-card ok"><div class="stat-label">Выполнение</div><div class="stat-value">{{ r.totals.completedPercent | number:'1.0-1' }}%</div><div class="stat-hint">от запланированных рейсов</div></div>
        <div class="stat-card info"><div class="stat-label">Среднее отклонение</div><div class="stat-value">{{ r.totals.avgDeviationMinutes !== null ? (r.totals.avgDeviationMinutes | number:'1.0-1') : '—' }}<span style="font-size:14px"> мин</span></div><div class="stat-hint">по завершённым рейсам</div></div>
        <div class="stat-card violet"><div class="stat-label">Результаты</div><div class="stat-value">{{ r.totals.ok }}</div><div class="stat-hint">part {{ r.totals.part }} · missed {{ r.totals.missed }} · early {{ r.totals.early }}</div></div>
      </div>

      <div class="grid grid-2" style="margin-bottom:16px">
        <div class="card">
          <div class="card-header"><h2>По маршрутам</h2></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Маршрут</th><th>Рейсов</th><th>Выполнено</th><th>ok</th><th>part</th><th>missed</th><th>Ср. отклонение</th></tr></thead>
              <tbody>
                @for (row of r.byRoute; track row.key) {
                  <tr>
                    <td><b>{{ row.label }}</b></td><td>{{ row.trips }}</td><td>{{ row.completed }}</td>
                    <td>{{ row.ok }}</td><td>{{ row.part }}</td><td>{{ row.missed }}</td>
                    <td>{{ row.avgDeviationMinutes !== null ? (row.avgDeviationMinutes | number:'1.0-1') + ' мин' : '—' }}</td>
                  </tr>
                } @empty { <tr><td colspan="7"><div class="empty">Нет данных</div></td></tr> }
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h2>По объектам</h2></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Объект</th><th>Рейсов</th><th>Выполнено</th><th>ok</th><th>part</th><th>missed</th><th>Ср. отклонение</th></tr></thead>
              <tbody>
                @for (row of r.byObject; track row.key) {
                  <tr>
                    <td><b>{{ row.label }}</b></td><td>{{ row.trips }}</td><td>{{ row.completed }}</td>
                    <td>{{ row.ok }}</td><td>{{ row.part }}</td><td>{{ row.missed }}</td>
                    <td>{{ row.avgDeviationMinutes !== null ? (row.avgDeviationMinutes | number:'1.0-1') + ' мин' : '—' }}</td>
                  </tr>
                } @empty { <tr><td colspan="7"><div class="empty">Нет данных</div></td></tr> }
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2>По датам</h2></div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Дата</th><th>Рейсов</th><th>Выполнено</th><th>ok</th><th>part</th><th>missed</th><th>early</th><th>Ср. отклонение</th></tr></thead>
            <tbody>
              @for (row of r.byDate; track row.key) {
                <tr>
                  <td><b>{{ row.label }}</b></td><td>{{ row.trips }}</td><td>{{ row.completed }}</td>
                  <td>{{ row.ok }}</td><td>{{ row.part }}</td><td>{{ row.missed }}</td><td>{{ row.early }}</td>
                  <td>{{ row.avgDeviationMinutes !== null ? (row.avgDeviationMinutes | number:'1.0-1') + ' мин' : '—' }}</td>
                </tr>
              } @empty { <tr><td colspan="8"><div class="empty">Нет данных</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    } @else if (detailed(); as d) {
      <div class="card">
        <div class="card-header"><h2>Детализированные рейсы</h2><span class="badge badge-blue">{{ d.total }} рейсов</span></div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Дата</th><th>Маршрут</th><th>Объект</th><th>Статус</th><th>Результат</th><th>Остановки</th><th>Отклонение</th><th></th></tr></thead>
            <tbody>
              @for (item of d.items; track item.trip.id) {
                <tr>
                  <td class="nowrap small">{{ item.trip.plannedStartUtc | date:'dd.MM.yyyy HH:mm' }}</td>
                  <td><b>{{ item.trip.routeNumber }}</b><div class="tiny muted">{{ item.trip.routeName }}</div></td>
                  <td>{{ item.trip.objectName || 'Без объекта' }}</td>
                  <td><span class="badge" [class.badge-green]="item.trip.status === 1" [class.badge-blue]="item.trip.status === 0" [class.badge-slate]="item.trip.status === 2" [class.badge-red]="item.trip.status === 3">{{ statusLabel(item.trip.status) }}</span></td>
                  <td>{{ resultLabel(item.trip.result) }}</td>
                  <td>{{ item.trip.visitedCount }} / {{ item.trip.stopsCount }}</td>
                  <td>@if (item.trip.deviationMinutes !== null) { <span [class.late]="item.trip.deviationMinutes > 0">{{ item.trip.deviationMinutes | number:'1.0-1' }} мин</span> } @else { — }</td>
                  <td><button class="btn btn-sm" type="button" (click)="openTripMap(item.trip.id)">Карта</button></td>
                </tr>
              } @empty { <tr><td colspan="8"><div class="empty">Нет данных</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    } @else {
      <div class="card"><div class="empty">Выберите параметры и постройте отчёт</div></div>
    }

    @if (mapTripId(); as id) {
      <app-modal [title]="'Карта рейса' + (mapData()?.trip ? ' ' + mapData()!.trip.routeNumber : '')" [wide]="true" (closed)="closeMap()">
        @if (mapLoading()) {
          <div class="empty">Загружаем трек…</div>
        } @else if (mapData(); as m) {
          <div class="report-map-layout">
            <div class="map-wrap" style="height:430px">
              <app-map [stops]="mapStops()" [lines]="mapLines()" [track]="mapTrack()" [autoFit]="true" />
            </div>
            <div class="stack" style="gap:10px;max-height:430px;overflow:auto">
              <div class="row between">
                <b>{{ m.trip.routeNumber }} — {{ m.trip.routeName }}</b>
                <span class="badge badge-blue">{{ m.stops.length }} остановок</span>
              </div>
              <div class="small muted">{{ m.trip.objectName || 'Без объекта' }} · {{ m.trip.plannedStartUtc | date:'dd.MM HH:mm' }}–{{ m.trip.plannedEndUtc | date:'HH:mm' }}</div>
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>Остановка</th><th>План</th><th>Факт</th><th>Откл.</th></tr></thead>
                  <tbody>
                    @for (s of m.stops; track s.position) {
                      <tr>
                        <td><span class="muted tiny">{{ s.position + 1 }}</span> {{ s.name }}</td>
                        <td>{{ s.plannedUtc ? (s.plannedUtc | date:'HH:mm') : '—' }}</td>
                        <td>{{ s.actualEntryUtc ? (s.actualEntryUtc | date:'HH:mm') : '—' }}</td>
                        <td>@if (s.deviation !== null) { <span [class.late]="s.deviation > 0">{{ s.deviation | number:'1.0-1' }}</span> } @else { — }</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              @if (m.events.length > 0) {
                <div class="timeline">
                  @for (e of m.events; track e.id) {
                    <div class="timeline-item">
                      <div class="small">{{ eventLabel(e.tp) }} @if (e.stop) { · {{ e.stop }} }</div>
                      <div class="tiny muted">{{ e.timestampUtc | date:'dd.MM HH:mm:ss' }}</div>
                    </div>
                  }
                </div>
              }
            </div>
          </div>
        }
        <div modal-foot><button class="btn btn-ghost" type="button" (click)="closeMap()">Закрыть</button></div>
      </app-modal>
    }
  `,
  styles: [`
    .late { color: var(--danger); font-weight: 700; }
    .report-map-layout { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(280px, 1fr); gap: 14px; align-items: start; }
    @media (max-width: 900px) { .report-map-layout { grid-template-columns: 1fr; } }
  `]
})
export class ReportsComponent {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly reportType = signal<ReportType>('base');
  readonly from = signal(this.dateString(-6));
  readonly to = signal(this.dateString(0));
  readonly routeFilter = signal<number | null>(null);
  readonly objectFilter = signal<string | null>(null);
  readonly complexKey = signal('');
  readonly routeGroupFilter = signal<number | null>(null);
  readonly objectGroupFilter = signal<string | null>(null);
  readonly search = signal('');
  readonly exportFormat = signal<'xlsx' | 'csv'>('xlsx');
  readonly exporting = signal(false);

  readonly routes = signal<RouteListItem[]>([]);
  readonly complexRoutes = signal<ComplexRoute[]>([]);
  readonly routeGroups = signal<RouteGroup[]>([]);
  readonly objects = signal<ObjectRef[]>([]);
  readonly objectGroups = signal<{ id: string; name: string }[]>([]);

  readonly report = signal<ReportResponse | null>(null);
  readonly detailed = signal<ReportDetailedResponse | null>(null);
  readonly reportLoading = signal(false);

  readonly mapTripId = signal<number | null>(null);
  readonly mapData = signal<ReportMapData | null>(null);
  readonly mapLoading = signal(false);

  private loadedDepotId: number | null = null;
  private requestSeq = 0;

  readonly needsSelection = computed(() =>
    (this.reportType() === 'complex' && !this.complexKey()) ||
    (this.reportType() === 'routeGroup' && this.routeGroupFilter() === null) ||
    (this.reportType() === 'objectGroup' && !this.objectGroupFilter()));

  readonly mapStops = computed<MapStop[]>(() => (this.mapData()?.stops ?? []).map(s => ({
    id: s.stopId, name: s.name, lat: s.lat, lon: s.lon, typesMask: 1
  })));
  readonly mapLines = computed<MapLine[]>(() => this.mapData() ? [{ points: this.mapData()!.line, color: '#2563eb', weight: 4, dashed: true }] : []);
  readonly mapTrack = computed<LatLon[]>(() => (this.mapData()?.track ?? []).map(t => ({ lat: t.lat, lon: t.lon })));

  constructor() {
    effect(() => {
      const depot = this.auth.currentDepot();
      this.reportType();
      this.from();
      this.to();
      this.routeFilter();
      this.objectFilter();
      this.complexKey();
      this.routeGroupFilter();
      this.objectGroupFilter();
      if (!depot) return;
      if (this.loadedDepotId !== depot.id) {
        this.loadedDepotId = depot.id;
        void this.loadReference(depot.id);
      }
      void this.loadReport(false);
    });
  }

  private dateString(offsetDays: number): string {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private async loadReference(depotId: number) {
    const [routes, complex, groups, objectsResult] = await Promise.all([
      firstValueFrom(this.api.listRoutes(depotId, null, '', 500)).catch(() => ({ items: [] as RouteListItem[] })),
      firstValueFrom(this.api.listComplexRoutes(depotId)).catch(() => [] as ComplexRoute[]),
      firstValueFrom(this.api.getRouteGroups(depotId)).catch(() => [] as RouteGroup[]),
      firstValueFrom(this.api.getObjects(depotId)).catch(() => ({ objects: [], groups: [] }))
    ]);
    this.routes.set(routes.items);
    this.complexRoutes.set(complex);
    this.routeGroups.set(groups);
    this.objects.set(objectsResult.objects.map(o => ({ id: o.id, name: o.name, groupId: o.groupId, groupName: o.groupName })));
    this.objectGroups.set(objectsResult.groups);
  }

  async loadReport(manual: boolean) {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    if (this.needsSelection()) {
      this.report.set(null);
      this.detailed.set(null);
      if (manual) this.toast.warning('Выберите объект отчёта');
      return;
    }
    const seq = ++this.requestSeq;
    this.reportLoading.set(true);
    try {
      const type = this.reportType();
      if (type === 'base' || type === 'detailed') {
        const routeIds = this.routeFilter() !== null ? [this.routeFilter()!] : undefined;
        const objectIds = this.objectFilter() ? [this.objectFilter()!] : undefined;
        if (type === 'base') {
          const result = await firstValueFrom(this.api.getReportBase(depot.id, this.from(), this.to(), routeIds, objectIds, this.search()));
          if (seq !== this.requestSeq) return;
          this.detailed.set(null);
          this.report.set(result);
        } else {
          const result = await firstValueFrom(this.api.getReportDetailed(depot.id, this.from(), this.to(), routeIds, objectIds, this.search()));
          if (seq !== this.requestSeq) return;
          this.report.set(null);
          this.detailed.set(result);
        }
      } else if (type === 'complex') {
        const [number, typeText] = this.complexKey().split('|');
        const result = await firstValueFrom(this.api.getReportComplex(depot.id, number, Number(typeText), this.from(), this.to()));
        if (seq !== this.requestSeq) return;
        this.detailed.set(null);
        this.report.set(result);
      } else if (type === 'routeGroup') {
        const result = await firstValueFrom(this.api.getReportRouteGroup(depot.id, this.routeGroupFilter()!, this.from(), this.to()));
        if (seq !== this.requestSeq) return;
        this.detailed.set(null);
        this.report.set(result);
      } else {
        const result = await firstValueFrom(this.api.getReportObjectGroup(depot.id, [this.objectGroupFilter()!], this.from(), this.to()));
        if (seq !== this.requestSeq) return;
        this.detailed.set(null);
        this.report.set(result);
      }
    } catch (err) {
      if (seq === this.requestSeq && manual) this.toast.error(this.toast.fromError(err));
      else if (seq === this.requestSeq) this.toast.error(this.toast.fromError(err));
    } finally {
      if (seq === this.requestSeq) this.reportLoading.set(false);
    }
  }

  exportReport() {
    const depot = this.auth.currentDepot();
    if (!depot || this.exporting()) return;
    if (this.needsSelection()) { this.toast.warning('Выберите объект отчёта'); return; }
    let routeIds: number[] | undefined;
    let objectIds: string[] | undefined;
    if (this.reportType() === 'base' || this.reportType() === 'detailed') {
      routeIds = this.routeFilter() !== null ? [this.routeFilter()!] : undefined;
      objectIds = this.objectFilter() ? [this.objectFilter()!] : undefined;
    } else if (this.reportType() === 'complex') {
      const c = this.complexRoutes().find(x => `${x.number}|${x.transportType}` === this.complexKey());
      routeIds = c?.routeIds;
    } else if (this.reportType() === 'routeGroup') {
      const g = this.routeGroups().find(x => x.id === this.routeGroupFilter());
      routeIds = g?.routeIds;
    } else {
      const groupId = this.objectGroupFilter();
      objectIds = this.objects().filter(o => o.groupId === groupId).map(o => o.id);
    }
    this.exporting.set(true);
    this.api.exportReport(depot.id, this.exportFormat(), this.from(), this.to(), routeIds, objectIds).subscribe({
      next: blob => {
        this.exporting.set(false);
        this.download(blob, `report-${this.from()}-${this.to()}.${this.exportFormat()}`);
      },
      error: err => { this.exporting.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  private download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  openTripMap(tripId: number) {
    this.mapTripId.set(tripId);
    this.mapData.set(null);
    this.mapLoading.set(true);
    this.api.getReportTripMap(tripId).subscribe({
      next: data => { this.mapData.set(data); this.mapLoading.set(false); },
      error: err => { this.mapLoading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }
  closeMap() {
    this.mapTripId.set(null);
    this.mapData.set(null);
    this.mapLoading.set(false);
  }

  typeLabel(type: number): string {
    return type === 1 ? 'Автобус' : type === 2 ? 'Троллейбус' : type === 3 ? 'Трамвай' : type === 4 ? 'Маршрутное такси' : 'Транспорт';
  }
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
  eventLabel(tp: number): string {
    return tp === 1 ? 'Начало рейса' : tp === 32 ? 'Вход в геозону' : tp === 128 ? 'Выход из геозоны' : tp === 256 ? 'Пропуск остановки' : tp === 2048 ? 'Съезд с линии' : 'Событие';
  }
}
