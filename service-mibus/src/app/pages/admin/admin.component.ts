import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import {
  AccountDto, GtfsPreview, LocatorLinkDto, PermissionDto, RouteGroup, RouteListItem, ServerNotificationDto
} from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';

interface DepotDetails {
  id: number; name: string; timezone: string; dstMode: string; online20Enabled: boolean;
  activationType: string; activationOffsetMinutes: number; lastModeChangeAtUtc: string | null;
  companyName: string; companyUrl: string; phone: string; email: string; isDepotActive: boolean;
}

interface AccountView extends AccountDto { depth: number; }

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [FormsModule, DatePipe, IconComponent, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.css'
})
export class AdminComponent {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly tabs = [
    { value: 'activation', label: 'Активация' }, { value: 'permissions', label: 'Права доступа' },
    { value: 'groups', label: 'Группы маршрутов' }, { value: 'settings', label: 'Настройки депо' },
    { value: 'locator', label: 'Локатор' }, { value: 'webhooks', label: 'Уведомления' }, { value: 'gtfs', label: 'GTFS' }
  ];
  readonly timezones = ['Europe/Moscow', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Europe/Kyiv', 'Asia/Yekaterinburg', 'Asia/Novosibirsk', 'Asia/Vladivostok', 'UTC', 'America/New_York', 'America/Chicago', 'America/Los_Angeles'];
  readonly eventTypes = [
    { bit: 1, label: 'Начало рейса' }, { bit: 32, label: 'Вход в геозону' }, { bit: 128, label: 'Выход из геозоны' },
    { bit: 256, label: 'Пропуск остановки' }, { bit: 2048, label: 'Съезд с линии' }
  ];

  readonly tab = signal('activation');
  readonly accounts = signal<AccountDto[]>([]);
  readonly accountSearch = signal('');
  readonly permissions = signal<PermissionDto[]>([]);
  readonly routeGroups = signal<RouteGroup[]>([]);
  readonly routes = signal<RouteListItem[]>([]);
  readonly groupSearch = signal('');

  readonly timezone = signal('Europe/Moscow');
  readonly dstMode = signal('None');
  readonly online20 = signal(true);
  readonly activationType = signal('schedule');
  readonly activationOffset = signal(10);
  readonly companyName = signal('');
  readonly companyUrl = signal('');
  readonly phone = signal('');
  readonly email = signal('');
  readonly savingSettings = signal(false);

  readonly locatorLinks = signal<LocatorLinkDto[]>([]);
  locatorTitle = '';
  readonly locatorGroupId = signal<number | null>(null);
  readonly locatorEditingId = signal<number | null>(null);

  readonly notifications = signal<ServerNotificationDto[]>([]);
  webhookName = '';
  webhookUrl = '';
  webhookMethod = 'POST';
  webhookActive = true;
  webhookMask = signal(0);
  readonly webhookEditingId = signal<number | null>(null);

  readonly gtfsPreview = signal<GtfsPreview | null>(null);
  readonly gtfsImporting = signal(false);
  readonly gtfsExporting = signal(false);
  readonly gtfsMerge = signal(true);
  readonly gtfsResult = signal('');
  readonly gtfsCompany = signal('');
  readonly gtfsUrl = signal('');
  readonly gtfsPhone = signal('');
  readonly gtfsEmail = signal('');

  readonly groupModalOpen = signal(false);
  readonly groupEditingId = signal<number | null>(null);
  readonly groupName = signal('');
  readonly groupRouteIds = signal<Set<number>>(new Set());
  readonly groupRouteSearch = signal('');
  readonly groupTypeFilter = signal<number | null>(null);

  private loadedDepotId: number | null = null;

  readonly accountViews = computed<AccountView[]>(() => {
    const list = this.accounts();
    return list.map(a => ({ ...a, depth: this.depth(a, list) }));
  });
  readonly filteredAccounts = computed(() => {
    const term = this.accountSearch().trim().toLowerCase();
    return this.accountViews().filter(a => !term || a.name.toLowerCase().includes(term) || a.login.toLowerCase().includes(term));
  });
  readonly filteredGroups = computed(() => {
    const term = this.groupSearch().trim().toLowerCase();
    return this.routeGroups().filter(g => !term || g.name.toLowerCase().includes(term));
  });
  readonly availableGroupRoutes = computed(() => {
    const selected = this.groupRouteIds();
    const term = this.groupRouteSearch().trim().toLowerCase();
    const type = this.groupTypeFilter();
    return this.routes().filter(r => !selected.has(r.id) && (type === null || r.transportType === type) &&
      (!term || r.number.toLowerCase().includes(term) || r.name.toLowerCase().includes(term)));
  });
  readonly selectedGroupRoutes = computed(() => {
    const selected = this.groupRouteIds();
    return this.routes().filter(r => selected.has(r.id));
  });

  constructor() {
    effect(() => {
      const depot = this.auth.currentDepot();
      if (depot && this.loadedDepotId !== depot.id) {
        this.loadedDepotId = depot.id;
        void this.loadAll(depot.id);
      }
    });
  }

  private depth(a: AccountDto, all: AccountDto[]): number {
    let d = 0;
    let current: AccountDto | undefined = a;
    const guard = new Set<number>();
    while (current?.parentId && !guard.has(current.parentId)) {
      guard.add(current.parentId);
      current = all.find(x => x.id === current!.parentId);
      d++;
      if (d > 20) break;
    }
    return d;
  }

  roleLabel(role: string): string {
    return role === 'ServiceAdmin' ? 'Администратор сервиса' : role === 'ChiefDispatcher' ? 'Главный диспетчер' : role === 'Dispatcher' ? 'Диспетчер' : role;
  }
  hasBit(mask: number, bit: number): boolean { return (mask & bit) !== 0; }

  private async loadAll(depotId: number) {
    const [accounts, permissions, groups, routes, depot, links, notifications] = await Promise.all([
      firstValueFrom(this.api.accountsTree()).catch(() => [] as AccountDto[]),
      firstValueFrom(this.api.getPermissions(depotId)).catch(() => [] as PermissionDto[]),
      firstValueFrom(this.api.getRouteGroups(depotId)).catch(() => [] as RouteGroup[]),
      firstValueFrom(this.api.listRoutes(depotId, null, '', 500)).catch(() => ({ items: [] as RouteListItem[] })),
      firstValueFrom(this.api.getDepot(depotId)).catch(() => null as Record<string, unknown> | null),
      firstValueFrom(this.api.getLocatorLinks(depotId)).catch(() => [] as LocatorLinkDto[]),
      firstValueFrom(this.api.getServerNotifications(depotId)).catch(() => [] as ServerNotificationDto[])
    ]);
    this.accounts.set(accounts);
    this.permissions.set(permissions);
    this.routeGroups.set(groups);
    this.routes.set(routes.items);
    this.locatorLinks.set(links);
    this.notifications.set(notifications);
    if (depot) {
      const d = depot as unknown as DepotDetails;
      this.timezone.set(d.timezone);
      this.dstMode.set(d.dstMode);
      this.online20.set(d.online20Enabled);
      this.activationType.set(d.activationType);
      this.activationOffset.set(d.activationOffsetMinutes);
      this.companyName.set(d.companyName ?? '');
      this.companyUrl.set(d.companyUrl ?? '');
      this.phone.set(d.phone ?? '');
      this.email.set(d.email ?? '');
      this.gtfsCompany.set(d.companyName ?? d.name ?? '');
      this.gtfsUrl.set(d.companyUrl ?? '');
      this.gtfsPhone.set(d.phone ?? '');
      this.gtfsEmail.set(d.email ?? '');
    }
  }

  // ---------- activation ----------
  toggleDepot(a: AccountDto, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    const request = checked ? this.api.activateDepot(a.id) : this.api.deactivateDepot(a.id);
    request.subscribe({
      next: () => {
        this.accounts.update(list => list.map(x => x.id === a.id ? { ...x, isDepotActive: checked } : x));
        this.toast.success(checked ? 'Депо активировано' : 'Депо деактивировано');
        void this.auth.refreshMe();
      },
      error: err => {
        (event.target as HTMLInputElement).checked = !checked;
        this.toast.error(this.toast.fromError(err));
      }
    });
  }

  // ---------- permissions ----------
  setPerm(p: PermissionDto, field: keyof PermissionDto, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    (p as unknown as Record<string, unknown>)[field] = checked;
    if (field === 'depotAdmin' && checked) {
      p.schemes = true; p.stopsCreate = true; p.stopsEdit = true; p.stopsDelete = true;
      p.routesView = true; p.routesEdit = true; p.objectsBind = true; p.trips = true; p.tracking = true;
      p.routeGroupId = null;
    }
    this.permissions.update(list => [...list]);
  }
  setPermissionGroup(p: PermissionDto, value: number | null) {
    p.routeGroupId = p.depotAdmin ? null : value;
  }
  savePermission(p: PermissionDto) {
    this.api.updatePermission(p.depotId, p.accountId, {
      depotAdmin: p.depotAdmin, schemes: p.schemes, stopsCreate: p.stopsCreate, stopsEdit: p.stopsEdit,
      stopsDelete: p.stopsDelete, routesView: p.routesView, routesEdit: p.routesEdit, objectsBind: p.objectsBind,
      trips: p.trips, tracking: p.tracking, routeGroupId: p.routeGroupId
    }).subscribe({
      next: () => { this.toast.success('Права сохранены'); void this.reloadPermissions(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  private async reloadPermissions() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    try { this.permissions.set(await firstValueFrom(this.api.getPermissions(depot.id))); } catch { /* ignore */ }
  }

  // ---------- groups ----------
  openGroup(g?: RouteGroup) {
    this.groupEditingId.set(g?.id ?? null);
    this.groupName.set(g?.name ?? '');
    this.groupRouteIds.set(new Set(g?.routeIds ?? []));
    this.groupRouteSearch.set('');
    this.groupTypeFilter.set(null);
    this.groupModalOpen.set(true);
  }
  addGroupRoute(id: number) { this.groupRouteIds.update(set => new Set(set).add(id)); }
  removeGroupRoute(id: number) { this.groupRouteIds.update(set => { const next = new Set(set); next.delete(id); return next; }); }
  saveGroup() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    if (!this.groupName().trim()) { this.toast.warning('Укажите имя группы'); return; }
    const body = { name: this.groupName().trim(), routeIds: [...this.groupRouteIds()] };
    const id = this.groupEditingId();
    const request = id ? this.api.updateRouteGroup(depot.id, id, body) : this.api.createRouteGroup(depot.id, body);
    request.subscribe({
      next: () => {
        this.groupModalOpen.set(false);
        this.toast.success(id ? 'Группа сохранена' : 'Группа создана');
        void this.reloadGroups();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  deleteGroup(g: RouteGroup) {
    const depot = this.auth.currentDepot();
    if (!depot || !window.confirm(`Удалить группу «${g.name}»?`)) return;
    this.api.deleteRouteGroup(depot.id, g.id).subscribe({
      next: () => { this.toast.success('Группа удалена'); void this.reloadGroups(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  private async reloadGroups() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    try {
      const [groups, perms] = await Promise.all([
        firstValueFrom(this.api.getRouteGroups(depot.id)),
        firstValueFrom(this.api.getPermissions(depot.id)).catch(() => [])
      ]);
      this.routeGroups.set(groups);
      this.permissions.set(perms);
    } catch { /* ignore */ }
  }

  // ---------- settings ----------
  setOnline20(event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    this.online20.set(checked);
    if (!checked && this.activationType() === 'stop') this.activationType.set('schedule');
  }
  saveSettings() {
    const depot = this.auth.currentDepot();
    if (!depot || this.savingSettings()) return;
    this.savingSettings.set(true);
    this.api.updateDepotSettings(depot.id, {
      timezone: this.timezone(), dstMode: this.dstMode(), online20Enabled: this.online20(),
      activationType: this.activationType(), activationOffsetMinutes: this.activationOffset(),
      companyName: this.companyName(), companyUrl: this.companyUrl(), phone: this.phone(), email: this.email()
    }).subscribe({
      next: () => {
        this.savingSettings.set(false);
        this.toast.success('Настройки депо сохранены');
        void this.auth.refreshMe();
      },
      error: err => { this.savingSettings.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  // ---------- locator links ----------
  saveLocatorLink() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    if (!this.locatorTitle.trim()) { this.toast.warning('Укажите заголовок'); return; }
    const body = { title: this.locatorTitle.trim(), routeGroupId: this.locatorGroupId() };
    const id = this.locatorEditingId();
    const request = id ? this.api.updateLocatorLink(id, body) : this.api.createLocatorLink(depot.id, body);
    request.subscribe({
      next: () => {
        this.toast.success(id ? 'Ссылка сохранена' : 'Ссылка создана');
        this.resetLocatorForm();
        void this.reloadLocatorLinks();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  resetLocatorForm() { this.locatorEditingId.set(null); this.locatorTitle = ''; this.locatorGroupId.set(null); }
  editLocator(l: LocatorLinkDto) {
    this.locatorEditingId.set(l.id);
    this.locatorTitle = l.title;
    this.locatorGroupId.set(l.routeGroupId);
  }
  copyLocator(l: LocatorLinkDto) {
    const url = `${window.location.origin}/locator/${l.token}`;
    void navigator.clipboard.writeText(url).then(() => this.toast.success('Ссылка скопирована: ' + url))
      .catch(() => this.toast.warning(url));
  }
  deleteLocator(l: LocatorLinkDto) {
    if (!window.confirm(`Удалить ссылку «${l.title}»?`)) return;
    this.api.deleteLocatorLink(l.id).subscribe({
      next: () => { this.toast.success('Ссылка удалена'); void this.reloadLocatorLinks(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  private async reloadLocatorLinks() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    try { this.locatorLinks.set(await firstValueFrom(this.api.getLocatorLinks(depot.id))); } catch { /* ignore */ }
  }

  // ---------- webhooks ----------
  toggleWebhookEvent(bit: number, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    this.webhookMask.update(mask => checked ? (mask | bit) : (mask & ~bit));
  }
  saveWebhook() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    if (!this.webhookUrl.trim()) { this.toast.warning('Укажите URL'); return; }
    const body = {
      name: this.webhookName || 'NimBus notifications', url: this.webhookUrl.trim(), method: this.webhookMethod,
      eventTypesMask: this.webhookMask(), isActive: this.webhookActive
    };
    const id = this.webhookEditingId();
    const request = id ? this.api.updateServerNotification(id, body) : this.api.createServerNotification(depot.id, body);
    request.subscribe({
      next: () => {
        this.toast.success(id ? 'Webhook сохранён' : 'Webhook создан');
        this.resetWebhookForm();
        void this.reloadWebhooks();
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  resetWebhookForm() {
    this.webhookEditingId.set(null); this.webhookName = ''; this.webhookUrl = ''; this.webhookMethod = 'POST';
    this.webhookActive = true; this.webhookMask.set(0);
  }
  editWebhook(n: ServerNotificationDto) {
    this.webhookEditingId.set(n.id);
    this.webhookName = n.name; this.webhookUrl = n.url; this.webhookMethod = n.method;
    this.webhookActive = n.isActive; this.webhookMask.set(n.eventTypesMask);
  }
  deleteWebhook(n: ServerNotificationDto) {
    if (!window.confirm(`Удалить webhook «${n.name}»?`)) return;
    this.api.deleteServerNotification(n.id).subscribe({
      next: () => { this.toast.success('Webhook удалён'); void this.reloadWebhooks(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
  private async reloadWebhooks() {
    const depot = this.auth.currentDepot();
    if (!depot) return;
    try { this.notifications.set(await firstValueFrom(this.api.getServerNotifications(depot.id))); } catch { /* ignore */ }
  }

  // ---------- GTFS ----------
  async exportGtfs() {
    const depot = this.auth.currentDepot();
    if (!depot || this.gtfsExporting()) return;
    this.gtfsExporting.set(true);
    try {
      const blob = await firstValueFrom(this.api.gtfsExport({
        depotId: depot.id, companyName: this.gtfsCompany(), companyUrl: this.gtfsUrl(),
        timezone: this.timezone(), phone: this.gtfsPhone(), email: this.gtfsEmail()
      }));
      this.download(blob, `gtfs-${depot.id}.zip`);
      this.toast.success('GTFS-архив сформирован');
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.gtfsExporting.set(false);
    }
  }
  onGtfsFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const depot = this.auth.currentDepot();
    if (!file || !depot) return;
    this.gtfsResult.set('');
    this.api.gtfsPreview(depot.id, file).subscribe({
      next: preview => { this.gtfsPreview.set(preview); input.value = ''; },
      error: err => { input.value = ''; this.toast.error(this.toast.fromError(err)); }
    });
  }
  async confirmGtfs() {
    const preview = this.gtfsPreview();
    const depot = this.auth.currentDepot();
    if (!preview || !depot || this.gtfsImporting()) return;
    this.gtfsImporting.set(true);
    try {
      const result = await firstValueFrom(this.api.gtfsConfirm({ importId: preview.importId, depotId: depot.id, mode: this.gtfsMerge() ? 'merge' : 'add' }));
      this.gtfsResult.set(`Импорт завершён: создано ${result.created}, обновлено ${result.updated}, пропущено ${result.skipped}`);
      this.toast.success('GTFS импортирован');
      this.gtfsPreview.set(null);
      void this.loadAll(depot.id);
    } catch (err) {
      this.toast.error(this.toast.fromError(err));
    } finally {
      this.gtfsImporting.set(false);
    }
  }

  private download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  }
}
