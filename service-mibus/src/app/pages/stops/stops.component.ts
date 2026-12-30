import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewChild, computed, effect, inject, signal, viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { KmlElement, StopDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';
import { LatLon, MapComponent, MapStop } from '../../shared/map.component';

interface StopEditor {
  id: number | null;
  name: string;
  description: string;
  typesMask: number;
  shapeType: 'circle' | 'polygon';
  lat: number;
  lon: number;
  radiusMeters: number;
  draftPoints: LatLon[];
}

interface TypeOption { bit: number; label: string; color: string; }

@Component({
  selector: 'app-stops',
  standalone: true,
  imports: [FormsModule, IconComponent, ModalComponent, MapComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stops.component.html',
  styleUrl: './stops.component.css'
})
export class StopsComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  readonly stops = signal<StopDto[]>([]);
  readonly loading = signal(false);
  readonly search = signal('');
  readonly typeFilter = signal<number | null>(null);
  readonly selectedStopId = signal<number | null>(null);
  readonly editor = signal<StopEditor | null>(null);
  readonly saving = signal(false);
  readonly exporting = signal(false);
  readonly selectionMode = signal(false);
  readonly selectedIds = signal<Set<number>>(new Set());

  readonly importPreview = signal<{ elements: KmlElement[]; warnings: string[] } | null>(null);
  readonly importSelected = signal<Set<number>>(new Set());
  readonly importSearch = signal('');
  readonly importTypesMask = signal(1);
  readonly importSaving = signal(false);

  readonly map = viewChild(MapComponent);

  readonly typeTabs: { label: string; value: number | null }[] = [
    { label: 'Все', value: null }, { label: 'Автобус', value: 1 }, { label: 'Троллейбус', value: 2 },
    { label: 'Трамвай', value: 3 }, { label: 'Маршрутное такси', value: 4 }, { label: 'Без типа', value: 0 }
  ];
  readonly typeOptions: TypeOption[] = [
    { bit: 1, label: 'Автобус', color: '#2563eb' }, { bit: 2, label: 'Троллейбус', color: '#7c3aed' },
    { bit: 4, label: 'Трамвай', color: '#ea580c' }, { bit: 8, label: 'Маршрутное такси', color: '#059669' }
  ];

  readonly canDelete = computed(() => {
    const d = this.auth.currentDepot();
    return !!d && (d.stopsDelete || d.isAdmin);
  });
  readonly allSelected = computed(() => this.stops().length > 0 && this.selectedIds().size === this.stops().length);
  readonly draftPoints = computed<LatLon[]>(() => {
    const e = this.editor();
    return e && e.shapeType === 'polygon' ? e.draftPoints : [];
  });
  readonly draftCircle = computed(() => {
    const e = this.editor();
    return e && e.shapeType === 'circle' ? { lat: e.lat, lon: e.lon, radiusMeters: e.radiusMeters } : null;
  });
  readonly filteredKml = computed(() => {
    const p = this.importPreview();
    if (!p) return [] as { index: number; element: KmlElement }[];
    const term = this.importSearch().trim().toLowerCase();
    return p.elements.map((element, index) => ({ index, element }))
      .filter(x => !term || x.element.name.toLowerCase().includes(term) || (x.element.description ?? '').toLowerCase().includes(term));
  });

  constructor() {
    const queryType = this.route.snapshot.queryParamMap.get('type');
    if (queryType !== null) this.typeFilter.set(Number(queryType));
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const type = params.get('type');
      this.typeFilter.set(type === null ? null : Number(type));
    });
    effect(() => {
      const depot = this.auth.currentDepot();
      const type = this.typeFilter();
      const text = this.search();
      if (depot) this.load(depot.id, type, text);
    });
  }

  ngOnDestroy() { /* map component cleans itself up */ }

  load(depotId: number, type: number | null, text: string) {
    this.loading.set(true);
    this.api.listStops(depotId, text, type).subscribe({
      next: result => {
        this.stops.set(result.items);
        this.loading.set(false);
        setTimeout(() => this.map()?.fit(), 80);
      },
      error: err => {
        this.loading.set(false);
        this.toast.error(this.toast.fromError(err));
      }
    });
  }

  reload() {
    const depot = this.auth.currentDepot();
    if (depot) this.load(depot.id, this.typeFilter(), this.search());
  }

  setType(value: number | null) { this.typeFilter.set(value); }

  hasBit(mask: number, bit: number): boolean { return (mask & bit) !== 0; }
  typeLabels(mask: number): string[] {
    if (mask === 0) return ['Без типа'];
    return this.typeOptions.filter(t => (mask & t.bit) !== 0).map(t => t.label);
  }

  typeColor(mask: number): string {
    if ((mask & 8) !== 0) return '#059669';
    if ((mask & 4) !== 0) return '#ea580c';
    if ((mask & 2) !== 0) return '#7c3aed';
    if ((mask & 1) !== 0) return '#2563eb';
    return '#94a3b8';
  }

  selectStop(s: StopDto) {
    if (this.selectionMode()) { this.toggleSelection(s.id); return; }
    this.selectedStopId.set(s.id);
    this.map()?.focusOn(s.lat, s.lon, 15);
  }

  onMapStopClick(stop: MapStop) {
    if (this.editor()) return;
    if (this.selectionMode()) { this.toggleSelection(stop.id); return; }
    const found = this.stops().find(s => s.id === stop.id);
    if (found) this.selectStop(found);
  }

  onMapClick(point: LatLon) {
    const e = this.editor();
    if (!e) return;
    if (e.shapeType === 'polygon') {
      this.editor.set({ ...e, draftPoints: [...e.draftPoints, point] });
    } else {
      this.editor.set({ ...e, lat: point.lat, lon: point.lon });
    }
  }

  onMapRightClick(point: LatLon) {
    if (this.editor()) return;
    this.openCreate(point);
  }

  openCreate(at?: LatLon) {
    const selected = this.stops().find(s => s.id === this.selectedStopId());
    const lat = at?.lat ?? selected?.lat ?? 59.932;
    const lon = at?.lon ?? selected?.lon ?? 30.335;
    this.editor.set({
      id: null, name: '', description: '', typesMask: 1, shapeType: 'circle',
      lat, lon, radiusMeters: 30, draftPoints: []
    });
    this.selectedStopId.set(null);
    this.map()?.focusOn(lat, lon, 16);
  }

  openEdit(s: StopDto) {
    const points = s.shapeType === 'polygon' && s.polygonGeoJson ? this.parsePolygon(s.polygonGeoJson) : [];
    this.editor.set({
      id: s.id, name: s.name, description: s.description ?? '', typesMask: s.typesMask,
      shapeType: s.shapeType === 'polygon' ? 'polygon' : 'circle',
      lat: s.lat, lon: s.lon, radiusMeters: s.radiusMeters || 30, draftPoints: points
    });
    this.selectedStopId.set(s.id);
    this.map()?.focusOn(s.lat, s.lon, 16);
  }

  closeEditor() { this.editor.set(null); }

  toggleType(bit: number, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    const e = this.editor();
    if (!e) return;
    this.editor.set({ ...e, typesMask: checked ? (e.typesMask | bit) : (e.typesMask & ~bit) });
  }

  setShape(value: string) {
    const e = this.editor();
    if (!e) return;
    const shape = value === 'polygon' ? 'polygon' : 'circle';
    if (shape === e.shapeType) return;
    this.editor.set({ ...e, shapeType: shape, draftPoints: [] });
  }

  clearPolygon() {
    const e = this.editor();
    if (e) this.editor.set({ ...e, draftPoints: [] });
  }

  parsePolygon(geojson: string): LatLon[] {
    try {
      const root = JSON.parse(geojson) as { coordinates?: unknown } | unknown[];
      const raw = Array.isArray(root) ? root : (root as { coordinates?: unknown }).coordinates;
      let ring = raw as unknown[];
      if (Array.isArray(ring) && Array.isArray(ring[0])) ring = ring[0] as unknown[];
      if (!Array.isArray(ring)) return [];
      return ring.filter((p): p is unknown[] => Array.isArray(p) && p.length >= 2)
        .map(p => ({ lat: Number(p[1]), lon: Number(p[0]) }));
    } catch {
      return [];
    }
  }

  saveEditor() {
    const e = this.editor();
    if (!e || this.saving()) return;
    if (!e.name.trim()) { this.toast.warning('Укажите название остановки'); return; }
    let lat = e.lat;
    let lon = e.lon;
    let polygonGeoJson: string | null = null;
    if (e.shapeType === 'polygon') {
      if (e.draftPoints.length < 3) { this.toast.warning('Для полигона нужно минимум 3 вершины'); return; }
      const ring = [...e.draftPoints, e.draftPoints[0]].map(p => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))]);
      polygonGeoJson = JSON.stringify({ type: 'Polygon', coordinates: [ring] });
      lat = e.draftPoints.reduce((sum, p) => sum + p.lat, 0) / e.draftPoints.length;
      lon = e.draftPoints.reduce((sum, p) => sum + p.lon, 0) / e.draftPoints.length;
    } else {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) { this.toast.warning('Укажите координаты остановки'); return; }
      if (!Number.isFinite(e.radiusMeters) || e.radiusMeters <= 0) { this.toast.warning('Радиус должен быть больше 0'); return; }
    }
    const depot = this.auth.currentDepot();
    if (!depot) return;
    const body = {
      name: e.name.trim(), description: e.description.trim(), typesMask: e.typesMask,
      shapeType: e.shapeType, lat, lon, radiusMeters: e.radiusMeters, polygonGeoJson, depotId: depot.id
    };
    this.saving.set(true);
    const request = e.id ? this.api.updateStop(e.id, body) : this.api.createStop(body);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(e.id ? 'Остановка обновлена' : 'Остановка создана');
        this.editor.set(null);
        this.reload();
      },
      error: err => {
        this.saving.set(false);
        this.toast.error(this.toast.fromError(err));
      }
    });
  }

  deleteStop(id: number, name: string) {
    if (!window.confirm(`Удалить остановку «${name}»?`)) return;
    this.api.deleteStop(id).subscribe({
      next: () => {
        this.toast.success('Остановка удалена');
        if (this.editor()?.id === id) this.editor.set(null);
        if (this.selectedStopId() === id) this.selectedStopId.set(null);
        this.reload();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  // ---------- selection / bulk ----------
  startSelection() {
    this.selectionMode.set(true);
    this.selectedIds.set(new Set());
  }
  exitSelection() {
    this.selectionMode.set(false);
    this.selectedIds.set(new Set());
  }
  toggleSelection(id: number, event?: Event) {
    const set = new Set(this.selectedIds());
    const checked = event ? (event.target as HTMLInputElement).checked : !set.has(id);
    if (checked) set.add(id); else set.delete(id);
    this.selectedIds.set(set);
  }
  toggleAllSelection() {
    if (this.allSelected()) this.selectedIds.set(new Set());
    else this.selectedIds.set(new Set(this.stops().map(s => s.id)));
  }
  bulkDelete() {
    const ids = [...this.selectedIds()];
    if (ids.length === 0) return;
    if (!window.confirm(`Удалить выбранные остановки (${ids.length})?`)) return;
    this.api.bulkDeleteStops(ids).subscribe({
      next: result => {
        if (result.blocked.length > 0) {
          this.toast.warning(`Удалено: ${result.deleted.length}. Не удалось удалить: ${result.blocked.length}. ${result.blocked[0].reason}`);
        } else {
          this.toast.success(`Удалено остановок: ${result.deleted.length}`);
        }
        this.exitSelection();
        this.reload();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  // ---------- KML ----------
  onKmlFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const depot = this.auth.currentDepot();
    if (!file || !depot) return;
    this.api.stopImportPreview(depot.id, file).subscribe({
      next: preview => {
        this.importPreview.set(preview);
        this.importSearch.set('');
        this.importSelected.set(new Set(preview.elements.map((_, i) => i)));
        input.value = '';
      },
      error: err => {
        input.value = '';
        this.toast.error(this.toast.fromError(err));
      }
    });
  }

  closeImport() {
    this.importPreview.set(null);
    this.importSelected.set(new Set());
    this.importSearch.set('');
  }

  toggleImportElement(index: number, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    const set = new Set(this.importSelected());
    if (checked) set.add(index); else set.delete(index);
    this.importSelected.set(set);
  }

  selectAllImport() {
    const p = this.importPreview();
    if (p) this.importSelected.set(new Set(p.elements.map((_, i) => i)));
  }

  clearImportSelection() { this.importSelected.set(new Set()); }

  toggleImportType(bit: number, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    this.importTypesMask.update(mask => checked ? (mask | bit) : (mask & ~bit));
  }

  confirmImport() {
    const preview = this.importPreview();
    const depot = this.auth.currentDepot();
    if (!preview || !depot || this.importSaving()) return;
    const elements = preview.elements.filter((_, index) => this.importSelected().has(index));
    if (elements.length === 0) return;
    this.importSaving.set(true);
    this.api.stopImportConfirm({ depotId: depot.id, elements, typesMask: this.importTypesMask() }).subscribe({
      next: result => {
        this.importSaving.set(false);
        this.toast.success(`Импортировано остановок: ${result.created}`);
        if (result.warnings.length) this.toast.warning(result.warnings[0]);
        this.closeImport();
        this.reload();
      },
      error: err => {
        this.importSaving.set(false);
        this.toast.error(this.toast.fromError(err));
      }
    });
  }

  exportKml() {
    const depot = this.auth.currentDepot();
    if (!depot || this.exporting()) return;
    this.exporting.set(true);
    this.api.stopExportKml(depot.id).subscribe({
      next: blob => {
        this.exporting.set(false);
        this.download(blob, 'stops.kml');
      },
      error: err => {
        this.exporting.set(false);
        this.toast.error(this.toast.fromError(err));
      }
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
}
