import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, viewChild
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { RouteDetails, RouteStop, ScheduleDto, SchemeDto, StopDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';
import { LatLon, MapComponent, MapLine, MapStop } from '../../shared/map.component';

interface PickerState { mode: 'add' | 'replace'; index: number; }

interface ScheduleForm {
  id: number | null;
  type: string;
  schemeId: number | null;
  objectId: string | null;
  relativePeriodMinutes: number | null;
  startTimeText: string;
}

interface ObjectData {
  autoAssign: boolean;
  objects: { objectId: string; name: string }[];
  groups: { objectId: string; name: string }[];
  availableObjects: { id: string; name: string; groupId: string | null }[];
  availableGroups: { id: string; name: string }[];
}

interface ObjectOption { id: string; name: string; }

@Component({
  selector: 'app-route-editor',
  standalone: true,
  imports: [FormsModule, RouterLink, IconComponent, ModalComponent, MapComponent, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './route-editor.component.html',
  styleUrl: './route-editor.component.css'
})
export class RouteEditorComponent {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly map = viewChild(MapComponent);

  readonly loading = signal(true);
  readonly routeData = signal<RouteDetails | null>(null);
  readonly tab = signal<'stops' | 'schedules' | 'objects' | 'properties'>('stops');
  readonly localStops = signal<RouteStop[]>([]);
  readonly stopsDirty = signal(false);
  readonly stopsSaving = signal(false);
  readonly schedules = signal<ScheduleDto[]>([]);
  readonly selectedSchedules = signal<Set<number>>(new Set());
  readonly dirtySchedules = signal<Set<number>>(new Set());
  readonly schedulesSaving = signal(false);
  readonly schemes = signal<SchemeDto[]>([]);
  readonly objectData = signal<ObjectData | null>(null);
  readonly objectSelected = signal<Set<string>>(new Set());
  readonly groupSelected = signal<Set<string>>(new Set());
  readonly objectAutoAssign = signal(false);
  readonly objectsSaving = signal(false);

  readonly propNumber = signal('');
  readonly propDescription = signal('');
  readonly propType = signal(1);
  readonly propAutoAssign = signal(false);
  readonly propsSaving = signal(false);

  readonly picker = signal<PickerState | null>(null);
  readonly pickerStops = signal<StopDto[]>([]);
  readonly pickerSearch = signal('');

  readonly scheduleForm = signal<ScheduleForm | null>(null);
  readonly scheduleFormSaving = signal(false);
  readonly bulkEditOpen = signal(false);
  readonly bulkScheme = signal<number | null>(null);
  readonly bulkObject = signal<string | null>(null);

  readonly route = computed<RouteDetails | null>(() => this.routeData());
  readonly canEdit = computed(() => {
    const d = this.auth.currentDepot();
    return !!d && (d.routesEdit || d.isAdmin);
  });
  readonly canBind = computed(() => {
    const d = this.auth.currentDepot();
    return !!d && (d.objectsBind || d.isAdmin);
  });
  readonly mapStops = computed<MapStop[]>(() => this.localStops().map(s => ({
    id: s.stopId, name: s.stopName, lat: s.lat, lon: s.lon, typesMask: s.typesMask,
    shapeType: s.shapeType, radiusMeters: s.radiusMeters, polygonGeoJson: s.polygonGeoJson, description: s.stopDescription
  })));
  readonly routeLines = computed<MapLine[]>(() => [{
    points: this.localStops().map(s => ({ lat: s.lat, lon: s.lon })),
    color: this.typeColor(this.routeData()?.transportType ?? 1), weight: 4
  }]);
  readonly pickerAvailable = computed(() => {
    const used = new Set(this.localStops().map(s => s.stopId));
    const term = this.pickerSearch().trim().toLowerCase();
    return this.pickerStops().filter(s => !used.has(s.id) &&
      (!term || s.name.toLowerCase().includes(term) || (s.description ?? '').toLowerCase().includes(term)));
  });
  readonly scheduleObjectOptions = computed<ObjectOption[]>(() => {
    const data = this.objectData();
    if (!data) return [];
    return [...data.availableObjects.map(o => ({ id: o.id, name: o.name })), ...data.availableGroups.map(g => ({ id: g.id, name: g.name }))];
  });

  constructor() {
    const id = Number(this.activatedRoute.snapshot.paramMap.get('id'));
    if (!Number.isFinite(id) || id <= 0) { this.loading.set(false); return; }
    void this.loadRoute(id);
  }

  private routeId(): number { return Number(this.activatedRoute.snapshot.paramMap.get('id')); }

  async loadRoute(id = this.routeId()) {
    this.loading.set(true);
    try {
      const r = await firstValueFrom(this.api.getRoute(id));
      this.applyRoute(r);
      await this.loadObjectData(r.id);
      await this.loadSchemes(r.depotId);
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.loading.set(false);
    }
  }

  private applyRoute(r: RouteDetails) {
    this.routeData.set(r);
    this.localStops.set([...r.stops]);
    this.stopsDirty.set(false);
    this.schedules.set(r.schedules.map(s => ({ ...s, stops: s.stops.map(x => ({ ...x })) })));
    this.selectedSchedules.set(new Set());
    this.dirtySchedules.set(new Set());
    this.propNumber.set(r.number);
    this.propDescription.set(r.description ?? '');
    this.propType.set(r.transportType);
    this.propAutoAssign.set(r.autoAssign);
    this.objectAutoAssign.set(r.autoAssign);
    this.objectSelected.set(new Set(r.objects.filter(o => !o.isGroup).map(o => o.objectId)));
    this.groupSelected.set(new Set(r.objects.filter(o => o.isGroup).map(o => o.objectId)));
    setTimeout(() => this.map()?.fit(), 80);
  }

  async reloadRoute() { await this.loadRoute(); }

  private async loadObjectData(id: number) {
    try {
      const data = await firstValueFrom(this.api.getRouteObjects(id));
      this.objectData.set({
        autoAssign: data.autoAssign, objects: data.objects, groups: data.groups,
        availableObjects: data.availableObjects, availableGroups: data.availableGroups
      });
      this.objectAutoAssign.set(data.autoAssign);
    } catch { /* objects may be unavailable without rights */ }
  }

  private async loadSchemes(depotId: number) {
    try { this.schemes.set(await firstValueFrom(this.api.getSchemes(depotId))); }
    catch { this.schemes.set([]); }
  }

  typeLabel(type: number): string {
    return type === 1 ? 'Автобус' : type === 2 ? 'Троллейбус' : type === 3 ? 'Трамвай' : type === 4 ? 'Маршрутное такси' : 'Транспорт';
  }
  typeColor(type: number): string {
    return type === 2 ? '#7c3aed' : type === 3 ? '#ea580c' : type === 4 ? '#059669' : '#2563eb';
  }
  stopColor(mask: number): string {
    if ((mask & 8) !== 0) return '#059669';
    if ((mask & 4) !== 0) return '#ea580c';
    if ((mask & 2) !== 0) return '#7c3aed';
    if ((mask & 1) !== 0) return '#2563eb';
    return '#94a3b8';
  }
  typeLabels(mask: number): string[] {
    if (mask === 0) return ['Без типа'];
    const list: string[] = [];
    if (mask & 1) list.push('Автобус');
    if (mask & 2) list.push('Троллейбус');
    if (mask & 4) list.push('Трамвай');
    if (mask & 8) list.push('Маршрутное такси');
    return list;
  }

  // ---------- stops ----------
  toggleEnabled() {
    const r = this.routeData();
    if (!r || !this.canEdit()) return;
    this.api.updateRoute(r.id, { isEnabled: !r.isEnabled }).subscribe({
      next: updated => { this.applyRoute(updated); this.toast.success(updated.isEnabled ? 'Маршрут включён' : 'Маршрут выключен'); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  moveStop(index: number, delta: number) {
    const list = [...this.localStops()];
    const next = index + delta;
    if (next < 0 || next >= list.length) return;
    [list[index], list[next]] = [list[next], list[index]];
    this.localStops.set(list.map((s, i) => ({ ...s, position: i })));
    this.stopsDirty.set(true);
  }

  removeStop(index: number) {
    const list = [...this.localStops()];
    if (list.length <= 2) { this.toast.warning('В маршруте должно остаться минимум две остановки'); return; }
    list.splice(index, 1);
    this.localStops.set(list.map((s, i) => ({ ...s, position: i })));
    this.stopsDirty.set(true);
  }

  openPickerAdd() {
    this.picker.set({ mode: 'add', index: this.localStops().length - 1 });
    this.pickerSearch.set('');
    this.loadPicker();
  }
  openPickerReplace(index: number) {
    this.picker.set({ mode: 'replace', index });
    this.pickerSearch.set('');
    this.loadPicker();
  }
  private loadPicker() {
    const r = this.routeData();
    const depot = this.auth.currentDepot();
    if (!r || !depot) return;
    this.api.listStops(depot.id, '', r.transportType, 1000).subscribe({
      next: result => this.pickerStops.set(result.items),
      error: err => { this.pickerStops.set([]); this.toast.error(this.toast.fromError(err)); }
    });
  }
  choosePickerStop(s: StopDto) {
    const p = this.picker();
    if (!p) return;
    const stop: RouteStop = {
      id: 0, position: p.mode === 'replace' ? p.index : p.index + 1,
      stopId: s.id, stopName: s.name, stopDescription: s.description, typesMask: s.typesMask,
      lat: s.lat, lon: s.lon, shapeType: s.shapeType, radiusMeters: s.radiusMeters, polygonGeoJson: s.polygonGeoJson
    };
    const list = [...this.localStops()];
    if (p.mode === 'replace') list[p.index] = stop;
    else list.splice(p.index + 1, 0, stop);
    this.localStops.set(list.map((x, i) => ({ ...x, position: i })));
    this.stopsDirty.set(true);
    this.picker.set(null);
  }

  saveStops() {
    const r = this.routeData();
    if (!r || !this.stopsDirty() || this.stopsSaving()) return;
    this.stopsSaving.set(true);
    this.api.updateRouteStops(r.id, { stopIds: this.localStops().map(s => s.stopId) }).subscribe({
      next: updated => {
        this.stopsSaving.set(false);
        this.applyRoute(updated);
        this.toast.success('Остановки маршрута сохранены');
        this.loadObjectData(updated.id);
      },
      error: err => { this.stopsSaving.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  toggleRing() {
    const r = this.routeData();
    if (!r || !this.canEdit()) return;
    if (this.stopsDirty()) { this.toast.warning('Сначала сохраните изменения остановок'); return; }
    if (r.isRing) {
      if (!window.confirm('Разъединить кольцевой маршрут?')) return;
      this.api.removeRing(r.id).subscribe({
        next: updated => { this.applyRoute(updated); this.toast.success('Маршрут разъединён'); },
        error: err => this.toast.error(this.toast.fromError(err))
      });
    } else {
      if (r.autoAssign && !window.confirm('Закольцовывание отключит автоназначение объектов. Продолжить?')) return;
      this.api.addRing(r.id, true).subscribe({
        next: updated => { this.applyRoute(updated); this.toast.success('Маршрут закольцован'); },
        error: err => this.toast.error(this.toast.fromError(err))
      });
    }
  }

  // ---------- schedules ----------
  scheduleStart(s: ScheduleDto): string {
    const first = s.stops.slice().sort((a, b) => a.position - b.position)[0];
    if (!first || first.timeMinutes < 0) return '—';
    return this.timeText(first);
  }
  timeText(row: { timeMinutes: number; dayOffset: number }): string {
    if (row.timeMinutes < 0) return '';
    const m = ((row.timeMinutes % 1440) + 1440) % 1440;
    const base = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    return row.dayOffset > 0 ? `${base} +${row.dayOffset}` : base;
  }
  private parseTime(text: string): { minutes: number; dayOffset: number } | null {
    const value = text.trim();
    if (!value) return { minutes: -1, dayOffset: 0 };
    const match = value.match(/^(\d{1,2}):(\d{2})(?:\s*\+(\d+))?$/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (minutes > 59 || hours > 47) return null;
    const total = hours * 60 + minutes + Number(match[3] ?? 0) * 1440;
    return { minutes: total % 1440, dayOffset: Math.floor(total / 1440) };
  }
  onTimeChange(sch: ScheduleDto, index: number, event: Event) {
    const value = (event.target as HTMLInputElement).value;
    const parsed = this.parseTime(value);
    if (!parsed) { this.toast.warning('Введите время в формате ЧЧ:ММ'); return; }
    const schedules = this.schedules().map(item => {
      if (item.id !== sch.id) return item;
      return { ...item, stops: item.stops.map((stop, i) => i === index ? { ...stop, timeMinutes: parsed.minutes, dayOffset: parsed.dayOffset } : stop) };
    });
    this.schedules.set(schedules);
    this.dirtySchedules.update(set => new Set(set).add(sch.id));
  }
  toggleScheduleSelection(id: number, event: Event) {
    const set = new Set(this.selectedSchedules());
    if ((event.target as HTMLInputElement).checked) set.add(id); else set.delete(id);
    this.selectedSchedules.set(set);
  }
  async saveDirtySchedules() {
    if (this.schedulesSaving() || this.dirtySchedules().size === 0) return;
    this.schedulesSaving.set(true);
    try {
      const dirty = new Set(this.dirtySchedules());
      for (const sch of this.schedules().filter(s => dirty.has(s.id))) {
        await firstValueFrom(this.api.updateSchedule(sch.id, {
          type: sch.type, schemeId: sch.schemeId, objectId: sch.objectId,
          relativePeriodMinutes: sch.relativePeriodMinutes,
          stops: sch.stops.map(s => ({ stopId: s.stopId, timeMinutes: s.timeMinutes, dayOffset: s.dayOffset, isMandatory: s.isMandatory }))
        }));
      }
      this.toast.success('Расписания сохранены');
      await this.reloadRoute();
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.schedulesSaving.set(false);
    }
  }

  openScheduleForm(sch?: ScheduleDto) {
    if (sch) {
      this.scheduleForm.set({
        id: sch.id, type: sch.type, schemeId: sch.schemeId, objectId: sch.objectId,
        relativePeriodMinutes: sch.relativePeriodMinutes, startTimeText: '06:00'
      });
    } else {
      this.scheduleForm.set({
        id: null, type: 'time', schemeId: null, objectId: null, relativePeriodMinutes: 60, startTimeText: '06:00'
      });
    }
  }
  setScheduleFormType(value: string) {
    const f = this.scheduleForm();
    if (f) this.scheduleForm.set({ ...f, type: value });
  }
  setScheduleFormScheme(value: unknown) {
    const f = this.scheduleForm();
    if (f) this.scheduleForm.set({ ...f, schemeId: value === null || value === '' ? null : Number(value) });
  }
  setScheduleFormObject(value: unknown) {
    const f = this.scheduleForm();
    if (f) this.scheduleForm.set({ ...f, objectId: value === null || value === '' ? null : String(value) });
  }
  async saveScheduleForm() {
    const f = this.scheduleForm();
    const r = this.routeData();
    if (!f || !r || this.scheduleFormSaving()) return;
    this.scheduleFormSaving.set(true);
    try {
      if (f.id) {
        await firstValueFrom(this.api.updateSchedule(f.id, {
          type: f.type, schemeId: f.schemeId ?? 0, objectId: f.objectId ?? '',
          relativePeriodMinutes: f.relativePeriodMinutes
        }));
        this.toast.success('Расписание сохранено');
      } else {
        const start = this.parseTime(f.startTimeText);
        if (!start || start.minutes < 0) { this.toast.warning('Укажите время начала в формате ЧЧ:ММ'); this.scheduleFormSaving.set(false); return; }
        await firstValueFrom(this.api.createSchedule(r.id, {
          type: f.type, schemeId: f.schemeId, objectId: f.objectId,
          relativePeriodMinutes: f.type === 'relative' ? f.relativePeriodMinutes : null,
          startTimeMinutes: start.minutes
        }));
        this.toast.success('Расписание создано');
      }
      this.scheduleForm.set(null);
      await this.reloadRoute();
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.scheduleFormSaving.set(false);
    }
  }
  copySchedule(sch: ScheduleDto) {
    const r = this.routeData();
    if (!r) return;
    this.api.copySchedule(r.id, { scheduleId: sch.id, offsetMinutes: 10 }).subscribe({
      next: () => { this.toast.success('Расписание скопировано'); void this.reloadRoute(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  deleteSchedule(sch: ScheduleDto) {
    if (!window.confirm('Удалить расписание? Строки расписания будут удалены.')) return;
    this.api.deleteSchedule(sch.id).subscribe({
      next: () => { this.toast.success('Расписание удалено'); void this.reloadRoute(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  openBulkEdit() {
    this.bulkScheme.set(null);
    this.bulkObject.set(null);
    this.bulkEditOpen.set(true);
  }
  applyBulkEdit() {
    const ids = [...this.selectedSchedules()];
    if (ids.length === 0) return;
    if (this.bulkScheme() === null && this.bulkObject() === null) { this.toast.warning('Выберите, что изменить'); return; }
    const body: Record<string, unknown> = { ids };
    if (this.bulkScheme() !== null) body['schemeId'] = this.bulkScheme();
    if (this.bulkObject() !== null) body['objectId'] = this.bulkObject();
    this.api.bulkUpdateSchedules(body).subscribe({
      next: () => {
        this.bulkEditOpen.set(false);
        this.toast.success('Расписания обновлены');
        this.selectedSchedules.set(new Set());
        void this.reloadRoute();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  bulkDeleteSchedules() {
    const ids = [...this.selectedSchedules()];
    if (ids.length === 0 || !window.confirm(`Удалить выбранные расписания (${ids.length})?`)) return;
    this.api.bulkDeleteSchedules(ids).subscribe({
      next: () => {
        this.toast.success('Расписания удалены');
        this.selectedSchedules.set(new Set());
        void this.reloadRoute();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  // ---------- objects ----------
  toggleObject(id: string, event: Event) {
    const set = new Set(this.objectSelected());
    if ((event.target as HTMLInputElement).checked) set.add(id); else set.delete(id);
    this.objectSelected.set(set);
  }
  toggleGroup(id: string, event: Event) {
    const set = new Set(this.groupSelected());
    if ((event.target as HTMLInputElement).checked) set.add(id); else set.delete(id);
    this.groupSelected.set(set);
  }
  setAutoAssign(event: Event) { this.objectAutoAssign.set((event.target as HTMLInputElement).checked); }
  saveObjects() {
    const r = this.routeData();
    if (!r || !this.canBind() || this.objectsSaving()) return;
    this.objectsSaving.set(true);
    this.api.updateRouteObjects(r.id, {
      objects: [...this.objectSelected()], groups: [...this.groupSelected()], autoAssign: this.objectAutoAssign()
    }).subscribe({
      next: () => {
        this.objectsSaving.set(false);
        this.toast.success('Привязка объектов сохранена');
        void this.reloadRoute();
      },
      error: err => { this.objectsSaving.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  // ---------- properties ----------
  setPropEnabled(event: Event) {
    const r = this.routeData();
    if (!r) return;
    this.api.updateRoute(r.id, { isEnabled: (event.target as HTMLInputElement).checked }).subscribe({
      next: updated => { this.applyRoute(updated); this.toast.success('Статус маршрута обновлён'); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  setPropAutoAssign(event: Event) { this.propAutoAssign.set((event.target as HTMLInputElement).checked); }
  saveProperties() {
    const r = this.routeData();
    if (!r || !this.canEdit() || this.propsSaving()) return;
    this.propsSaving.set(true);
    this.api.updateRoute(r.id, {
      number: this.propNumber().trim(), description: this.propDescription().trim(),
      transportType: this.propType(), autoAssign: this.propAutoAssign()
    }).subscribe({
      next: updated => {
        this.propsSaving.set(false);
        this.applyRoute(updated);
        this.toast.success('Свойства маршрута сохранены');
      },
      error: err => { this.propsSaving.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }
}
