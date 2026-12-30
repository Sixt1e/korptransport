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
  template: `
    <div class="page-head">
      <div>
        <h1>Администрирование депо</h1>
        <p>Активация, права доступа, группы маршрутов, настройки депо, локатор, webhook-уведомления и GTFS.</p>
      </div>
    </div>

    <div class="tabs">
      @for (t of tabs; track t.value) {
        <button type="button" class="tab" [class.active]="tab() === t.value" (click)="tab.set(t.value)">{{ t.label }}</button>
      }
    </div>

    @if (tab() === 'activation') {
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Активация депо</h2>
            <div class="small muted" style="margin-top:3px">Включает доступ к депо для нижестоящих учётных записей. Активируйте на максимально высоком уровне иерархии.</div>
          </div>
          <div class="search"><input class="input" placeholder="Фильтр по имени" [ngModel]="accountSearch()" (ngModelChange)="accountSearch.set($event)" /></div>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Учётная запись</th><th>Логин</th><th>Роль</th><th>Депо</th><th>Статус</th><th></th></tr></thead>
            <tbody>
              @for (a of filteredAccounts(); track a.id) {
                <tr>
                  <td><span [style.padding-left.px]="a.depth * 18">{{ a.name }}</span></td>
                  <td class="small muted">{{ a.login }}</td>
                  <td class="small">{{ roleLabel(a.role) }}</td>
                  <td>@if (a.depotId) { <span class="badge badge-blue">{{ a.depotName }}</span> } @else { <span class="badge badge-slate">Нет депо</span> }</td>
                  <td>
                    @if (a.depotId) {
                      <span class="badge" [class.badge-green]="a.isDepotActive" [class.badge-slate]="!a.isDepotActive">{{ a.isDepotActive ? 'Активно' : 'Деактивировано' }}</span>
                    } @else { <span class="badge badge-amber">Нет депо</span> }
                  </td>
                  <td class="right">
                    <label class="checkbox" [title]="a.depotId ? 'Переключить активацию' : 'Учётная запись не привязана к депо'">
                      <input type="checkbox" [checked]="a.isDepotActive" [disabled]="!a.depotId" (change)="toggleDepot(a, $event)" />
                    </label>
                  </td>
                </tr>
              } @empty { <tr><td colspan="6"><div class="empty">Учётные записи не найдены</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    }

    @if (tab() === 'permissions') {
      <div class="card">
        <div class="card-header">
          <div><h2>Права доступа</h2><div class="small muted" style="margin-top:3px">Зависимости: «Привязка объектов» включает просмотр и редактирование маршрутов; «Рейсы» и «Слежение» включают просмотр маршрутов.</div></div>
        </div>
        <div class="table-wrap">
          <table class="table permission-table">
            <thead>
              <tr>
                <th>Пользователь</th>
                <th>Депо</th>
                <th>Схемы</th>
                <th colspan="3">Остановки</th>
                <th colspan="3">Маршруты</th>
                <th>Рейсы</th>
                <th>Слежение</th>
                <th>Группа</th>
                <th></th>
              </tr>
              <tr class="sub-head">
                <th></th><th></th><th></th><th>Созд.</th><th>Изм.</th><th>Удал.</th>
                <th>Просм.</th><th>Ред.</th><th>Привязка</th><th></th><th></th><th></th><th></th>
              </tr>
            </thead>
            <tbody>
              @for (p of permissions(); track p.accountId) {
                <tr>
                  <td><b>{{ p.accountName }}</b><div class="tiny muted">{{ p.login }} · {{ roleLabel(p.role) }}</div></td>
                  <td><input type="checkbox" [checked]="p.depotAdmin" (change)="setPerm(p, 'depotAdmin', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.schemes" (change)="setPerm(p, 'schemes', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.stopsCreate" (change)="setPerm(p, 'stopsCreate', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.stopsEdit" (change)="setPerm(p, 'stopsEdit', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.stopsDelete" (change)="setPerm(p, 'stopsDelete', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.routesView" (change)="setPerm(p, 'routesView', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.routesEdit" (change)="setPerm(p, 'routesEdit', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.objectsBind" (change)="setPerm(p, 'objectsBind', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.trips" (change)="setPerm(p, 'trips', $event)" /></td>
                  <td><input type="checkbox" [checked]="p.tracking" (change)="setPerm(p, 'tracking', $event)" /></td>
                  <td>
                    <select class="select input-sm" style="min-width:150px" [ngModel]="p.routeGroupId" (ngModelChange)="setPermissionGroup(p, $event)" [disabled]="p.depotAdmin">
                      <option [ngValue]="null">Все маршруты</option>
                      @for (g of routeGroups(); track g.id) { <option [ngValue]="g.id">{{ g.name }}</option> }
                    </select>
                  </td>
                  <td><button class="btn btn-sm btn-primary" type="button" (click)="savePermission(p)">Сохранить</button></td>
                </tr>
              } @empty { <tr><td colspan="13"><div class="empty">Нет пользователей</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    }

    @if (tab() === 'groups') {
      <div class="toolbar">
        <div class="search"><input class="input" placeholder="Поиск группы" [ngModel]="groupSearch()" (ngModelChange)="groupSearch.set($event)" /></div>
        <div class="grow"></div>
        <button class="btn btn-primary" type="button" (click)="openGroup()"><app-icon name="plus" /> Создать группу</button>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Группа</th><th>Маршруты</th><th></th></tr></thead>
            <tbody>
              @for (g of filteredGroups(); track g.id) {
                <tr>
                  <td><b>{{ g.name }}</b></td>
                  <td><div class="chips">@for (r of g.routes; track r.id) { <span class="chip">{{ r.number }} · {{ r.name }}</span> } @empty { <span class="muted small">Нет маршрутов</span> }</div></td>
                  <td class="actions">
                    <button class="btn-icon" type="button" (click)="openGroup(g)"><app-icon name="edit" [size]="15" /></button>
                    <button class="btn-icon" type="button" (click)="deleteGroup(g)"><app-icon name="trash" [size]="15" /></button>
                  </td>
                </tr>
              } @empty { <tr><td colspan="3"><div class="empty">Групп маршрутов нет</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    }

    @if (tab() === 'settings') {
      <div class="card" style="max-width:820px">
        <div class="card-header"><h2>Настройки депо</h2></div>
        <div class="card-body">
          <div class="form-row">
            <div class="field"><label class="label">Временная зона</label>
              <select class="select" [ngModel]="timezone()" (ngModelChange)="timezone.set($event)">
                @for (tz of timezones; track tz) { <option [value]="tz">{{ tz }}</option> }
              </select>
            </div>
            <div class="field"><label class="label">Переход на летнее время</label>
              <select class="select" [ngModel]="dstMode()" (ngModelChange)="dstMode.set($event)">
                <option value="None">Нет</option><option value="Europe">Европа</option><option value="NorthAmerica">Северная Америка</option>
              </select>
            </div>
          </div>
          <div class="row" style="margin-bottom:14px">
            <label class="checkbox"><input type="checkbox" [checked]="online20()" (change)="setOnline20($event)" /> Online 2.0</label>
          </div>
          <div class="form-row">
            <div class="field"><label class="label">Тип активации рейсов</label>
              <select class="select" [ngModel]="activationType()" (ngModelChange)="activationType.set($event)">
                <option value="schedule">По расписанию</option>
                <option value="stop" [disabled]="!online20()">При посещении остановки</option>
              </select>
            </div>
            <div class="field"><label class="label">Смещение активации, минут</label>
              <input class="input" type="number" [min]="activationType() === 'stop' ? 1 : 5" [max]="activationType() === 'stop' ? 60 : 10" [ngModel]="activationOffset()" (ngModelChange)="activationOffset.set(+$event)" />
            </div>
          </div>
          <div class="info-box">Режим активации нельзя менять чаще одного раза в 30 секунд. «При посещении остановки» доступен только при включённом Online 2.0.</div>
          <div class="form-row">
            <div class="field"><label class="label">Название компании (GTFS)</label><input class="input" [ngModel]="companyName()" (ngModelChange)="companyName.set($event)" /></div>
            <div class="field"><label class="label">URL компании</label><input class="input" [ngModel]="companyUrl()" (ngModelChange)="companyUrl.set($event)" /></div>
          </div>
          <div class="form-row">
            <div class="field"><label class="label">Телефон</label><input class="input" [ngModel]="phone()" (ngModelChange)="phone.set($event)" /></div>
            <div class="field"><label class="label">E-mail</label><input class="input" [ngModel]="email()" (ngModelChange)="email.set($event)" /></div>
          </div>
          <button class="btn btn-primary" type="button" [disabled]="savingSettings()" (click)="saveSettings()">{{ savingSettings() ? 'Сохранение…' : 'Сохранить настройки' }}</button>
        </div>
      </div>
    }

    @if (tab() === 'locator') {
      <div class="card" style="margin-bottom:16px">
        <div class="card-header"><h2>Публичные ссылки локатора</h2></div>
        <div class="card-body">
          <div class="form-row">
            <div class="field"><label class="label">Заголовок</label><input class="input" [(ngModel)]="locatorTitle" placeholder="Онлайн-табло центра" /></div>
            <div class="field"><label class="label">Группа маршрутов</label>
              <select class="select" [ngModel]="locatorGroupId()" (ngModelChange)="locatorGroupId.set($event)">
                <option [ngValue]="null">Все маршруты</option>
                @for (g of routeGroups(); track g.id) { <option [ngValue]="g.id">{{ g.name }}</option> }
              </select>
            </div>
          </div>
          <button class="btn btn-primary" type="button" (click)="saveLocatorLink()">{{ locatorEditingId() ? 'Сохранить ссылку' : 'Создать ссылку' }}</button>
          @if (locatorEditingId()) { <button class="btn btn-ghost" type="button" (click)="resetLocatorForm()">Отмена</button> }
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Название</th><th>Группа</th><th>Последнее использование</th><th>Посещений</th><th>Ссылка</th><th></th></tr></thead>
            <tbody>
              @for (l of locatorLinks(); track l.id) {
                <tr>
                  <td><b>{{ l.title }}</b></td>
                  <td>{{ l.routeGroupName || 'Все маршруты' }}</td>
                  <td class="small">{{ l.lastUsedAtUtc ? (l.lastUsedAtUtc | date:'dd.MM.yyyy HH:mm') : '—' }}</td>
                  <td>{{ l.visits }}</td>
                  <td><button class="btn btn-sm" type="button" (click)="copyLocator(l)">Копировать</button></td>
                  <td class="actions">
                    <button class="btn-icon" type="button" (click)="editLocator(l)"><app-icon name="edit" [size]="15" /></button>
                    <button class="btn-icon" type="button" (click)="deleteLocator(l)"><app-icon name="trash" [size]="15" /></button>
                  </td>
                </tr>
              } @empty { <tr><td colspan="6"><div class="empty">Ссылок локатора нет</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    }

    @if (tab() === 'webhooks') {
      <div class="card" style="margin-bottom:16px">
        <div class="card-header"><h2>Webhook-уведомления</h2></div>
        <div class="card-body">
          <div class="form-row">
            <div class="field"><label class="label">Название</label><input class="input" [(ngModel)]="webhookName" placeholder="NimBus notifications" /></div>
            <div class="field"><label class="label">URL</label><input class="input" [(ngModel)]="webhookUrl" placeholder="https://example.com/hook" /></div>
            <div class="field"><label class="label">Метод</label><select class="select" [(ngModel)]="webhookMethod"><option value="POST">POST</option><option value="GET">GET</option></select></div>
          </div>
          <div class="field"><label class="label">Типы событий</label>
            <div class="chips">
              @for (e of eventTypes; track e.bit) {
                <label class="checkbox" style="border:1px solid var(--border);border-radius:999px;padding:4px 10px">
                  <input type="checkbox" [checked]="hasBit(webhookMask(), e.bit)" (change)="toggleWebhookEvent(e.bit, $event)" /> {{ e.label }}
                </label>
              }
            </div>
          </div>
          <div class="row">
            <label class="checkbox"><input type="checkbox" [(ngModel)]="webhookActive" /> Активно</label>
            <button class="btn btn-primary" type="button" (click)="saveWebhook()">{{ webhookEditingId() ? 'Сохранить' : 'Создать' }}</button>
            @if (webhookEditingId()) { <button class="btn btn-ghost" type="button" (click)="resetWebhookForm()">Отмена</button> }
          </div>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Название</th><th>URL</th><th>Метод</th><th>События</th><th>Активно</th><th>Последнее</th><th></th></tr></thead>
            <tbody>
              @for (n of notifications(); track n.id) {
                <tr>
                  <td><b>{{ n.name }}</b></td><td class="small">{{ n.url }}</td><td>{{ n.method }}</td>
                  <td><div class="chips">@for (e of eventTypes; track e.bit) { @if (hasBit(n.eventTypesMask, e.bit)) { <span class="chip">{{ e.label }}</span> } }</div></td>
                  <td><span class="badge" [class.badge-green]="n.isActive" [class.badge-slate]="!n.isActive">{{ n.isActive ? 'Активно' : 'Выключено' }}</span></td>
                  <td class="small">{{ n.lastTriggeredAtUtc ? (n.lastTriggeredAtUtc | date:'dd.MM HH:mm') : '—' }}</td>
                  <td class="actions">
                    <button class="btn-icon" type="button" (click)="editWebhook(n)"><app-icon name="edit" [size]="15" /></button>
                    <button class="btn-icon" type="button" (click)="deleteWebhook(n)"><app-icon name="trash" [size]="15" /></button>
                  </td>
                </tr>
              } @empty { <tr><td colspan="7"><div class="empty">Webhook-уведомления не настроены</div></td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    }

    @if (tab() === 'gtfs') {
      <div class="grid grid-2" style="align-items:start">
        <div class="card">
          <div class="card-header"><h2>Экспорт GTFS</h2></div>
          <div class="card-body">
            <p class="muted small">Экспортируются все маршруты (включая выключенные), остановки, расписания и схемы действия.</p>
            <div class="field"><label class="label">Название компании</label><input class="input" [ngModel]="gtfsCompany()" (ngModelChange)="gtfsCompany.set($event)" /></div>
            <div class="field"><label class="label">URL</label><input class="input" [ngModel]="gtfsUrl()" (ngModelChange)="gtfsUrl.set($event)" /></div>
            <div class="form-row">
              <div class="field"><label class="label">Телефон</label><input class="input" [ngModel]="gtfsPhone()" (ngModelChange)="gtfsPhone.set($event)" /></div>
              <div class="field"><label class="label">E-mail</label><input class="input" [ngModel]="gtfsEmail()" (ngModelChange)="gtfsEmail.set($event)" /></div>
            </div>
            <button class="btn btn-primary" type="button" [disabled]="gtfsExporting()" (click)="exportGtfs()">{{ gtfsExporting() ? 'Готовим архив…' : 'Экспортировать GTFS' }}</button>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h2>Импорт GTFS</h2></div>
          <div class="card-body">
            <p class="muted small">Файл до 10 МБ. Маршруты без расписаний не импортируются; ограничение — 100 остановок на маршрут.</p>
            <div class="row" style="margin-bottom:12px">
              <button class="btn" type="button" (click)="gtfsInput.click()"><app-icon name="plus" /> Выбрать ZIP</button>
              <input #gtfsInput type="file" hidden accept=".zip" (change)="onGtfsFile($event)" />
              <label class="checkbox"><input type="checkbox" [checked]="gtfsMerge()" (change)="gtfsMerge.set($any($event.target).checked)" /> Слияние (заменять одноимённые)</label>
            </div>
            @if (gtfsPreview(); as p) {
              <div class="info-box">Остановок: <b>{{ p.counts.stops }}</b> · маршрутов: <b>{{ p.counts.routes }}</b> · рейсов: <b>{{ p.counts.trips }}</b></div>
              @if (p.warnings.length > 0) { <div class="warn-box">@for (w of p.warnings; track w) { <div>{{ w }}</div> }</div> }
              <div style="max-height:160px;overflow:auto;border:1px solid var(--border);border-radius:10px;margin-bottom:10px">
                @for (r of p.routes; track r.routeId) {
                  <div class="kml-row"><span class="grow">{{ r.shortName }} · {{ r.longName }}</span><span class="tiny muted">{{ r.trips }} рейсов</span></div>
                }
              </div>
              <button class="btn btn-primary" type="button" [disabled]="gtfsImporting()" (click)="confirmGtfs()">{{ gtfsImporting() ? 'Импортируем…' : 'Импортировать' }}</button>
            }
            @if (gtfsResult()) { <div class="info-box" style="margin-top:10px">{{ gtfsResult() }}</div> }
          </div>
        </div>
      </div>
    }

    @if (groupModalOpen()) {
      <app-modal [title]="groupEditingId() ? 'Группа маршрутов' : 'Новая группа маршрутов'" [wide]="true" (closed)="groupModalOpen.set(false)">
        <div class="field"><label class="label">Имя группы * (уникально в депо)</label><input class="input" [ngModel]="groupName()" (ngModelChange)="groupName.set($event)" placeholder="Центр" /></div>
        <div class="form-row">
          <div class="field"><input class="input" placeholder="Поиск маршрута" [ngModel]="groupRouteSearch()" (ngModelChange)="groupRouteSearch.set($event)" /></div>
          <div class="field"><select class="select" [ngModel]="groupTypeFilter()" (ngModelChange)="groupTypeFilter.set($event)">
            <option [ngValue]="null">Все типы</option><option [ngValue]="1">Автобус</option><option [ngValue]="2">Троллейбус</option><option [ngValue]="3">Трамвай</option><option [ngValue]="4">Маршрутное такси</option>
          </select></div>
        </div>
        <div class="grid grid-2" style="gap:12px">
          <div>
            <div class="label">Доступные маршруты</div>
            <div style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:10px;margin-top:5px">
              @for (r of availableGroupRoutes(); track r.id) {
                <div class="kml-row" (click)="addGroupRoute(r.id)"><span class="grow">{{ r.number }} — {{ r.name }}</span><span class="muted">＋</span></div>
              } @empty { <div class="empty small">Нет доступных маршрутов</div> }
            </div>
          </div>
          <div>
            <div class="label">В группе ({{ groupRouteIds().size }})</div>
            <div style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:10px;margin-top:5px">
              @for (r of selectedGroupRoutes(); track r.id) {
                <div class="kml-row"><span class="grow">{{ r.number }} — {{ r.name }}</span><button class="btn-icon" type="button" (click)="removeGroupRoute(r.id)">×</button></div>
              } @empty { <div class="empty small">Маршруты не выбраны</div> }
            </div>
          </div>
        </div>
        <div modal-foot>
          <button class="btn btn-ghost" type="button" (click)="groupModalOpen.set(false)">Отмена</button>
          <button class="btn btn-primary" type="button" (click)="saveGroup()">Сохранить группу</button>
        </div>
      </app-modal>
    }
  `,
  styles: [`
    .permission-table td, .permission-table th { text-align: center; }
    .permission-table td:first-child, .permission-table th:first-child { text-align: left; }
    .permission-table input[type=checkbox] { width: 15px; height: 15px; accent-color: var(--primary); }
    .permission-table .sub-head th { background: #fff; border-bottom: 1px solid var(--border); font-size: 10px; padding-top: 0; }
  `]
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
