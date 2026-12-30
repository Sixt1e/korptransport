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
  templateUrl: './reports.component.html',
  styleUrl: './reports.component.css'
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
