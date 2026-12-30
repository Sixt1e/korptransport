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
  template: `
    <div class="page-head">
      <div>
        <h1>Остановки</h1>
        <p>Справочник остановок депо, геозоны и участие в маршрутах. Клик по карте выбирает остановку, правый клик создаёт новую.</p>
      </div>
      <div class="row">
        <button class="btn" type="button" (click)="kmlInput.click()">
          <app-icon name="plus" /> Импорт KML/KMZ
        </button>
        <button class="btn" type="button" (click)="exportKml()" [disabled]="exporting()">
          <app-icon name="copy" /> Экспорт KML
        </button>
        <button class="btn btn-primary" type="button" (click)="openCreate()">
          <app-icon name="plus" /> Добавить
        </button>
        <input #kmlInput type="file" hidden accept=".kml,.kmz" (change)="onKmlFile($event)" />
      </div>
    </div>

    <div class="stops-layout">
      <div class="card split-left">
        <div class="card-header" style="padding:12px 14px">
          <div class="pill-tabs">
            @for (tab of typeTabs; track tab.label) {
              <button type="button" class="pill-tab" [class.active]="typeFilter() === tab.value" (click)="setType(tab.value)">
                {{ tab.label }}
              </button>
            }
          </div>
        </div>
        <div style="padding:12px 14px;border-bottom:1px solid var(--border)">
          <div class="search">
            <input class="input" placeholder="Поиск по имени или описанию" [ngModel]="search()" (ngModelChange)="search.set($event)" />
          </div>
        </div>
        <div class="row between" style="padding:9px 14px;border-bottom:1px solid var(--border)">
          <span class="muted small">Найдено: {{ stops().length }}</span>
          <div class="row">
            @if (selectionMode()) {
              <button class="btn btn-sm" type="button" (click)="toggleAllSelection()">{{ allSelected() ? 'Снять все' : 'Выделить все' }}</button>
              <button class="btn btn-sm btn-danger" type="button" [disabled]="selectedIds().size === 0" (click)="bulkDelete()">Удалить ({{ selectedIds().size }})</button>
              <button class="btn btn-sm btn-ghost" type="button" (click)="exitSelection()">Отмена</button>
            } @else if (canDelete()) {
              <button class="btn btn-sm btn-ghost" type="button" (click)="startSelection()">Выбрать</button>
            }
          </div>
        </div>
        <div class="scroll">
          @if (loading()) {
            <div style="padding:18px"><div class="skeleton" style="height:44px;margin-bottom:9px"></div><div class="skeleton" style="height:44px"></div></div>
          } @else if (stops().length === 0) {
            <div class="empty">Остановки не найдены</div>
          } @else {
            @for (s of stops(); track s.id) {
              <div class="list-item" [class.active]="selectedStopId() === s.id" (click)="selectStop(s)">
                <div class="row" style="align-items:flex-start">
                  @if (selectionMode()) {
                    <input type="checkbox" style="margin-top:3px;width:15px;height:15px;accent-color:var(--primary)"
                           [checked]="selectedIds().has(s.id)" (click)="$event.stopPropagation()" (change)="toggleSelection(s.id, $event)" />
                  }
                  <span class="type-dot" style="margin-top:5px" [style.background]="typeColor(s.typesMask)"></span>
                  <div class="grow" style="min-width:0">
                    <div class="list-item-title">{{ s.name }}</div>
                    <div class="list-item-sub">{{ s.description || 'Без описания' }}</div>
                    <div class="chips" style="margin-top:5px">
                      @for (label of typeLabels(s.typesMask); track label) { <span class="chip">{{ label }}</span> }
                      @if (s.routeCount > 0) {
                        <span class="chip" style="background:var(--primary-soft);color:var(--primary-dark)">маршруты: {{ s.routes.join(', ') }}</span>
                      }
                      <span class="chip">{{ s.shapeType === 'polygon' ? 'полигон' : 'круг' }}</span>
                    </div>
                  </div>
                  <div class="list-item-actions hover-actions">
                    <button class="btn-icon" type="button" title="Редактировать" (click)="$event.stopPropagation(); openEdit(s)"><app-icon name="edit" [size]="15" /></button>
                    @if (canDelete()) {
                      <button class="btn-icon" type="button" title="Удалить" (click)="$event.stopPropagation(); deleteStop(s.id, s.name)"><app-icon name="trash" [size]="15" /></button>
                    }
                  </div>
                </div>
              </div>
            }
          }
        </div>
      </div>

      <div class="map-wrap" style="height: calc(100vh - 225px);min-height:420px">
        <app-map [stops]="stops()" [selectedStopId]="selectedStopId()"
                 [draftPoints]="draftPoints()" [draftCircle]="draftCircle()" [autoFit]="true"
                 (stopClick)="onMapStopClick($event)" (mapClick)="onMapClick($event)" (mapRightClick)="onMapRightClick($event)" />
      </div>
    </div>

    @if (editor(); as e) {
      <div class="stop-editor card fade-in">
        <div class="card-header">
          <h2>{{ e.id ? 'Остановка' : 'Новая остановка' }}</h2>
          <button class="close-x" type="button" (click)="closeEditor()">×</button>
        </div>
        <div class="card-body">
          <div class="field">
            <label class="label">Название *</label>
            <input class="input" [(ngModel)]="e.name" placeholder="Например, Площадь Восстания" />
          </div>
          <div class="field">
            <label class="label">Описание</label>
            <textarea class="textarea" [(ngModel)]="e.description" placeholder="Адрес или ориентир"></textarea>
          </div>
          <div class="field">
            <label class="label">Типы транспорта</label>
            <div class="chips">
              @for (t of typeOptions; track t.bit) {
                <label class="checkbox" style="border:1px solid var(--border);border-radius:999px;padding:4px 10px">
                  <input type="checkbox" [checked]="hasBit(e.typesMask, t.bit)" (change)="toggleType(t.bit, $event)" />
                  {{ t.label }}
                </label>
              }
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label class="label">Форма геозоны</label>
              <select class="select" [ngModel]="e.shapeType" (ngModelChange)="setShape($event)">
                <option value="circle">Круг</option>
                <option value="polygon">Полигон</option>
              </select>
            </div>
            @if (e.shapeType === 'circle') {
              <div class="field">
                <label class="label">Радиус, м</label>
                <input class="input" type="number" min="5" max="5000" [(ngModel)]="e.radiusMeters" />
              </div>
            }
          </div>
          @if (e.shapeType === 'polygon') {
            <div class="info-box">
              Кликните по карте, чтобы добавить вершины. Точек: <b>{{ e.draftPoints.length }}</b>. Для полигона нужно минимум 3 точки.
              @if (e.draftPoints.length > 0) { <button class="btn btn-sm" type="button" style="margin-left:8px" (click)="clearPolygon()">Очистить</button> }
            </div>
          }
          <div class="form-row">
            <div class="field">
              <label class="label">Широта</label>
              <input class="input" type="number" step="0.000001" [(ngModel)]="e.lat" [disabled]="e.shapeType === 'polygon'" />
            </div>
            <div class="field">
              <label class="label">Долгота</label>
              <input class="input" type="number" step="0.000001" [(ngModel)]="e.lon" [disabled]="e.shapeType === 'polygon'" />
            </div>
          </div>
          <div class="tiny muted">Клик по карте задаёт центр круга; для полигона — добавляет вершину.</div>
          <div class="row between" style="margin-top:16px">
            @if (e.id && canDelete()) {
              <button class="btn btn-danger btn-sm" type="button" (click)="deleteStop(e.id, e.name)">Удалить</button>
            } @else { <span></span> }
            <div class="row">
              <button class="btn btn-ghost" type="button" (click)="closeEditor()">Отмена</button>
              <button class="btn btn-primary" type="button" [disabled]="saving()" (click)="saveEditor()">{{ saving() ? 'Сохранение…' : 'Сохранить' }}</button>
            </div>
          </div>
        </div>
      </div>
    }

    @if (importPreview(); as preview) {
      <app-modal title="Импорт KML/KMZ" [wide]="true" (closed)="closeImport()">
        <div class="row between">
          <span class="muted small">Найдено элементов: <b>{{ preview.elements.length }}</b>. Выбрано: <b>{{ importSelected().size }}</b></span>
          <div class="row">
            <button class="btn btn-sm" type="button" (click)="selectAllImport()">Выделить все</button>
            <button class="btn btn-sm" type="button" (click)="clearImportSelection()">Снять выделение</button>
          </div>
        </div>
        <div class="field" style="margin-top:12px">
          <input class="input" placeholder="Поиск по названию" [ngModel]="importSearch()" (ngModelChange)="importSearch.set($event)" />
        </div>
        <div class="field">
          <label class="label">Тип транспорта для импортируемых остановок</label>
          <div class="chips">
            @for (t of typeOptions; track t.bit) {
              <label class="checkbox" style="border:1px solid var(--border);border-radius:999px;padding:4px 10px">
                <input type="checkbox" [checked]="hasBit(importTypesMask(), t.bit)" (change)="toggleImportType(t.bit, $event)" />
                {{ t.label }}
              </label>
            }
          </div>
        </div>
        @if (preview.warnings.length > 0) {
          <div class="warn-box">@for (w of preview.warnings; track w) { <div>{{ w }}</div> }</div>
        }
        <div style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:10px">
          @for (item of filteredKml(); track item.index) {
            <label class="kml-row">
              <input type="checkbox" [checked]="importSelected().has(item.index)" (change)="toggleImportElement(item.index, $event)" />
              <span class="grow">{{ item.element.name }}</span>
              <span class="muted small">{{ item.element.shapeType === 'polygon' ? 'полигон' : 'круг' }}</span>
            </label>
          } @empty {
            <div class="empty">Ничего не найдено</div>
          }
        </div>
        <div modal-foot class="row">
          <button class="btn btn-ghost" type="button" (click)="closeImport()">Отмена</button>
          <button class="btn btn-primary" type="button" [disabled]="importSelected().size === 0 || importSaving()" (click)="confirmImport()">
            {{ importSaving() ? 'Импортируем…' : 'Импортировать (' + importSelected().size + ')' }}
          </button>
        </div>
      </app-modal>
    }
  `,
  styles: [`
    .type-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
  `]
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
