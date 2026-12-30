import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { ComplexRoute, Release, RouteListItem, ScheduleDto, SchemeDto, StopDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';

interface ReleaseForm {
  id: number | null;
  number: string;
  schemeId: number | null;
  scheduleIds: Set<number>;
}

interface ScheduleOption { schedule: ScheduleDto; routeName: string; }

@Component({
  selector: 'app-routes-list',
  standalone: true,
  imports: [FormsModule, RouterLink, IconComponent, ModalComponent, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './routes-list.component.html',
  styleUrl: './routes-list.component.css'
})
export class RoutesListComponent {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly view = signal<'routes' | 'releases'>('routes');
  readonly routes = signal<RouteListItem[]>([]);
  readonly loading = signal(false);
  readonly search = signal('');
  readonly typeFilter = signal<number | null>(null);
  readonly selectionMode = signal(false);
  readonly selectedIds = signal<Set<number>>(new Set());

  readonly complexRoutes = signal<ComplexRoute[]>([]);
  readonly complexLoading = signal(false);
  readonly releaseSearch = signal('');

  readonly createOpen = signal(false);
  readonly createNumber = signal('');
  readonly createDescription = signal('');
  readonly createType = signal(1);
  readonly createRing = signal(false);
  readonly createStops = signal<StopDto[]>([]);
  readonly createSelected = signal<StopDto[]>([]);
  readonly createStopSearch = signal('');
  readonly createStopsLoading = signal(false);
  readonly creating = signal(false);

  readonly bindOpen = signal(false);
  readonly bindData = signal<{ objects: { id: string; name: string; groupId: string | null }[]; groups: { id: string; name: string }[] } | null>(null);
  readonly bindSelectedObjects = signal<Set<string>>(new Set());
  readonly bindSelectedGroups = signal<Set<string>>(new Set());

  readonly selectedComplex = signal<ComplexRoute | null>(null);
  readonly complexReleases = signal<Release[]>([]);
  readonly complexSchedules = signal<ScheduleOption[]>([]);
  readonly complexSchemes = signal<SchemeDto[]>([]);
  readonly releaseObjectOptions = signal<{ id: string; name: string }[]>([]);
  readonly releaseForm = signal<ReleaseForm | null>(null);
  readonly releaseSaving = signal(false);

  readonly typeTabs: { label: string; value: number | null }[] = [
    { label: 'Все', value: null }, { label: 'Автобус', value: 1 }, { label: 'Троллейбус', value: 2 },
    { label: 'Трамвай', value: 3 }, { label: 'Маршрутное такси', value: 4 }
  ];

  readonly canEdit = computed(() => {
    const d = this.auth.currentDepot();
    return !!d && (d.routesEdit || d.isAdmin);
  });
  readonly allSelected = computed(() => this.routes().length > 0 && this.selectedIds().size === this.routes().length);
  readonly availableCreateStops = computed(() => {
    const selected = new Set(this.createSelected().map(s => s.id));
    const term = this.createStopSearch().trim().toLowerCase();
    return this.createStops().filter(s => !selected.has(s.id) &&
      (!term || s.name.toLowerCase().includes(term) || (s.description ?? '').toLowerCase().includes(term)));
  });
  readonly releaseScheduleOptions = computed<ScheduleOption[]>(() => {
    const form = this.releaseForm();
    if (!form) return [];
    return this.complexSchedules().filter(x => x.schedule.schemeId === form.schemeId);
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
      const view = this.view();
      const type = this.typeFilter();
      const text = this.search();
      if (depot && view === 'routes') this.loadRoutes(depot.id, type, text);
    });
    effect(() => {
      const depot = this.auth.currentDepot();
      const view = this.view();
      const type = this.typeFilter();
      const text = this.releaseSearch();
      if (depot && view === 'releases') this.loadComplex(depot.id, type, text);
    });
  }

  loadRoutes(depotId: number, type: number | null, text: string) {
    this.loading.set(true);
    this.api.listRoutes(depotId, type, text).subscribe({
      next: result => { this.routes.set(result.items); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  loadComplex(depotId: number, type: number | null, text: string) {
    this.complexLoading.set(true);
    this.api.listComplexRoutes(depotId, type, text).subscribe({
      next: list => { this.complexRoutes.set(list); this.complexLoading.set(false); },
      error: err => { this.complexLoading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  reload() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    if (this.view() === 'routes') this.loadRoutes(depot.id, this.typeFilter(), this.search());
    else this.loadComplex(depot.id, this.typeFilter(), this.releaseSearch());
  }

  setType(value: number | null) { this.typeFilter.set(value); }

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
  openRoute(r: RouteListItem) { void this.router.navigate(['/routes', r.id]); }

  // ---------- row actions ----------
  toggleEnabled(r: RouteListItem) {
    this.api.updateRoute(r.id, { isEnabled: !r.isEnabled }).subscribe({
      next: () => { this.toast.success(r.isEnabled ? 'Маршрут выключен' : 'Маршрут включён'); this.reload(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  copyRoute(r: RouteListItem) {
    this.api.copyRoute(r.id).subscribe({
      next: copy => { this.toast.success('Маршрут скопирован'); this.reload(); void this.router.navigate(['/routes', copy.id]); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  deleteRoute(r: RouteListItem) {
    if (!window.confirm(`Удалить маршрут ${r.number}? История рейсов сохранится в отчётах.`)) return;
    this.api.deleteRoute(r.id).subscribe({
      next: () => { this.toast.success('Маршрут удалён'); this.reload(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  // ---------- selection/bulk ----------
  startSelection() { this.selectionMode.set(true); this.selectedIds.set(new Set()); }
  exitSelection() { this.selectionMode.set(false); this.selectedIds.set(new Set()); }
  toggleSelection(id: number, event?: Event) {
    const set = new Set(this.selectedIds());
    const checked = event ? (event.target as HTMLInputElement).checked : !set.has(id);
    if (checked) set.add(id); else set.delete(id);
    this.selectedIds.set(set);
  }
  toggleAllSelection() {
    if (this.allSelected()) this.selectedIds.set(new Set());
    else this.selectedIds.set(new Set(this.routes().map(r => r.id)));
  }
  bulkEnable(enabled: boolean) {
    const ids = [...this.selectedIds()];
    if (ids.length === 0) return;
    this.api.bulkEnableRoutes(ids, enabled).subscribe({
      next: () => { this.toast.success(enabled ? 'Маршруты включены' : 'Маршруты выключены'); this.exitSelection(); this.reload(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  bulkDelete() {
    const ids = [...this.selectedIds()];
    if (ids.length === 0 || !window.confirm(`Удалить выбранные маршруты (${ids.length})?`)) return;
    this.api.bulkDeleteRoutes(ids).subscribe({
      next: () => { this.toast.success('Маршруты удалены'); this.exitSelection(); this.reload(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  openBind() {
    const ids = [...this.selectedIds()];
    if (ids.length === 0) return;
    this.bindSelectedObjects.set(new Set());
    this.bindSelectedGroups.set(new Set());
    this.api.getRouteObjects(ids[0]).subscribe({
      next: data => {
        this.bindData.set({ objects: data.availableObjects, groups: data.availableGroups });
        this.bindOpen.set(true);
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  toggleBindObject(id: string, event: Event) {
    const set = new Set(this.bindSelectedObjects());
    if ((event.target as HTMLInputElement).checked) set.add(id); else set.delete(id);
    this.bindSelectedObjects.set(set);
  }
  toggleBindGroup(id: string, event: Event) {
    const set = new Set(this.bindSelectedGroups());
    if ((event.target as HTMLInputElement).checked) set.add(id); else set.delete(id);
    this.bindSelectedGroups.set(set);
  }
  saveBind() {
    const ids = [...this.selectedIds()];
    this.api.bulkBindRoutes({ routeIds: ids, objects: [...this.bindSelectedObjects()], groups: [...this.bindSelectedGroups()] }).subscribe({
      next: () => { this.bindOpen.set(false); this.toast.success('Привязка обновлена'); this.exitSelection(); this.reload(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  // ---------- create route ----------
  openCreate() {
    this.createNumber.set('');
    this.createDescription.set('');
    this.createType.set(1);
    this.createRing.set(false);
    this.createSelected.set([]);
    this.createStopSearch.set('');
    this.createOpen.set(true);
    this.loadCreateStops();
  }
  loadCreateStops() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    this.createStopsLoading.set(true);
    this.api.listStops(depot.id, '', this.createType(), 1000).subscribe({
      next: result => { this.createStops.set(result.items); this.createStopsLoading.set(false); },
      error: err => { this.createStopsLoading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }
  setCreateType(value: unknown) {
    const type = Number(value);
    this.createType.set(type);
    this.createSelected.set([]);
    this.loadCreateStops();
  }
  setCreateRing(event: Event) { this.createRing.set((event.target as HTMLInputElement).checked); }
  addCreateStop(s: StopDto) {
    if (this.createSelected().some(x => x.id === s.id)) return;
    if (this.createSelected().length >= 100) { this.toast.warning('Маршрут не может содержать более 100 остановок'); return; }
    this.createSelected.update(list => [...list, s]);
  }
  removeCreateStop(index: number) { this.createSelected.update(list => list.filter((_, i) => i !== index)); }
  moveCreateStop(index: number, delta: number) {
    const list = [...this.createSelected()];
    const next = index + delta;
    if (next < 0 || next >= list.length) return;
    [list[index], list[next]] = [list[next], list[index]];
    this.createSelected.set(list);
  }
  saveCreate() {
    const depot = this.auth.currentDepot();
    if (!depot || this.creating()) return;
    if (!this.createNumber().trim()) { this.toast.warning('Укажите номер маршрута'); return; }
    if (this.createSelected().length < 2) { this.toast.warning('Выберите минимум две остановки'); return; }
    this.creating.set(true);
    this.api.createRoute({
      number: this.createNumber().trim(), stopIds: this.createSelected().map(s => s.id),
      isRing: this.createRing(), transportType: this.createType(),
      description: this.createDescription().trim(), depotId: depot.id
    }).subscribe({
      next: route => {
        this.creating.set(false);
        this.createOpen.set(false);
        this.toast.success('Маршрут создан');
        this.reload();
        void this.router.navigate(['/routes', route.id]);
      },
      error: err => { this.creating.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  // ---------- complex routes / releases ----------
  async openComplex(c: ComplexRoute) {
    this.selectedComplex.set(c);
    this.releaseForm.set(null);
    this.complexReleases.set([]);
    this.complexSchedules.set([]);
    this.complexSchemes.set([]);
    this.releaseObjectOptions.set([]);
    await this.loadComplexDetails(c, true);
  }

  closeComplex() {
    this.selectedComplex.set(null);
    this.releaseForm.set(null);
  }

  async loadComplexDetails(c: ComplexRoute, showLoader = false) {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    if (showLoader) this.complexLoading.set(true);
    try {
      const releases = await firstValueFrom(this.api.listReleases(depot.id, c.number, c.transportType));
      const scheduleArrays = await Promise.all(c.routeIds.map(id => firstValueFrom(this.api.listSchedules(id))));
      const scheduleOptions: ScheduleOption[] = [];
      c.routeIds.forEach((_, i) => {
        const routeName = c.routeNames[i] ?? `Маршрут ${c.number}`;
        for (const schedule of scheduleArrays[i] ?? []) scheduleOptions.push({ schedule, routeName });
      });
      let schemes: SchemeDto[] = [];
      try { schemes = await firstValueFrom(this.api.getSchemes(depot.id)); } catch { schemes = []; }
      let objects: { id: string; name: string }[] = [];
      if (c.routeIds.length > 0) {
        try {
          const data = await firstValueFrom(this.api.getRouteObjects(c.routeIds[0]));
          objects = [...data.availableObjects.map(o => ({ id: o.id, name: o.name })), ...data.availableGroups.map(g => ({ id: g.id, name: g.name }))];
        } catch { objects = []; }
      }
      this.complexReleases.set(releases);
      this.complexSchedules.set(scheduleOptions);
      this.complexSchemes.set(schemes);
      this.releaseObjectOptions.set(objects);
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.complexLoading.set(false);
    }
  }

  scheduleStart(s: ScheduleDto): string {
    const first = s.stops.slice().sort((a, b) => a.position - b.position)[0];
    if (!first) return '—';
    const minutes = ((first.timeMinutes % 1440) + 1440) % 1440;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}${first.dayOffset > 0 ? ' +1' : ''}`;
  }

  openCreateRelease() {
    const schedules = this.complexSchedules();
    const firstScheme = schedules.find(x => x.schedule.schemeId !== null)?.schedule.schemeId ?? null;
    this.releaseForm.set({ id: null, number: '', schemeId: firstScheme, scheduleIds: new Set() });
  }

  openEditRelease(r: Release) {
    this.releaseForm.set({ id: r.id, number: r.number, schemeId: r.schemeId, scheduleIds: new Set(r.schedules.map(s => s.id)) });
  }

  onReleaseSchemeChange(value: unknown) {
    const form = this.releaseForm();
    if (!form) return;
    const schemeId = value === null || value === '' || value === undefined ? null : Number(value);
    const allowed = new Set(this.complexSchedules().filter(x => x.schedule.schemeId === schemeId).map(x => x.schedule.id));
    const scheduleIds = new Set([...form.scheduleIds].filter(id => allowed.has(id)));
    this.releaseForm.set({ ...form, schemeId, scheduleIds });
  }

  toggleReleaseSchedule(id: number, event: Event) {
    const form = this.releaseForm();
    if (!form) return;
    const set = new Set(form.scheduleIds);
    if ((event.target as HTMLInputElement).checked) set.add(id); else set.delete(id);
    this.releaseForm.set({ ...form, scheduleIds: set });
  }

  async saveReleaseForm() {
    const form = this.releaseForm();
    const complex = this.selectedComplex();
    const depot = this.auth.currentDepot();
    if (!form || !complex || !depot || this.releaseSaving()) return;
    if (!form.number.trim()) { this.toast.warning('Укажите номер выпуска'); return; }
    if (form.scheduleIds.size === 0) { this.toast.warning('Выберите минимум одно расписание'); return; }
    this.releaseSaving.set(true);
    const body = { number: form.number.trim(), schemeId: form.schemeId, scheduleIds: [...form.scheduleIds] };
    try {
      if (form.id) await firstValueFrom(this.api.updateRelease(form.id, body));
      else await firstValueFrom(this.api.createRelease(depot.id, complex.number, complex.transportType, body));
      this.releaseForm.set(null);
      this.toast.success(form.id ? 'Выпуск сохранён' : 'Выпуск создан');
      await this.loadComplexDetails(complex);
      this.loadComplex(depot.id, this.typeFilter(), this.releaseSearch());
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.releaseSaving.set(false);
    }
  }

  deleteRelease(r: Release) {
    if (!window.confirm(`Удалить выпуск ${r.number}?`)) return;
    const complex = this.selectedComplex();
    const depot = this.auth.currentDepot();
    this.api.deleteRelease(r.id).subscribe({
      next: () => {
        this.toast.success('Выпуск удалён');
        if (complex) void this.loadComplexDetails(complex);
        if (depot) this.loadComplex(depot.id, this.typeFilter(), this.releaseSearch());
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  setReleaseObject(r: Release, event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    this.api.assignReleaseObject(r.id, value || null).subscribe({
      next: () => {
        this.toast.success('Объект выпуска обновлён');
        const complex = this.selectedComplex();
        if (complex) void this.loadComplexDetails(complex);
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
}
