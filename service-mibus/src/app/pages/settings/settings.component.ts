import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { UserSettings } from '../../core/models';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div>
        <h1>Настройки пользователя</h1>
        <p>Профиль, выбранное депо, отображение и параметры слежения.</p>
      </div>
    </div>

    <div class="grid grid-2" style="align-items:start">
      <div class="card">
        <div class="card-header"><h2>Профиль</h2></div>
        <div class="card-body">
          <div class="row" style="margin-bottom:14px">
            <div class="avatar" style="width:48px;height:48px;font-size:17px">{{ initials() }}</div>
            <div>
              <div class="strong">{{ auth.me()?.name }}</div>
              <div class="small muted">{{ auth.me()?.login }} · {{ roleLabel(auth.me()?.role) }}</div>
            </div>
          </div>
          <div class="field"><label class="label">Депо (при нескольких доступных)</label>
            <select class="select" [ngModel]="selectedDepotId()" (ngModelChange)="selectDepot($event)">
              @for (d of auth.depots(); track d.id) { <option [ngValue]="d.id">{{ d.name }}</option> }
            </select>
          </div>
          <div class="form-row">
            <div class="field"><label class="label">Язык</label>
              <select class="select" [ngModel]="language()" (ngModelChange)="language.set($event)"><option value="ru">Русский</option><option value="en">English</option></select>
            </div>
            <div class="field"><label class="label">Формат даты</label>
              <select class="select" [ngModel]="dateFormat()" (ngModelChange)="dateFormat.set($event)">
                <option value="dd.MM.yyyy">ДД.ММ.ГГГГ</option><option value="yyyy-MM-dd">ГГГГ-ММ-ДД</option><option value="MM/dd/yyyy">ММ/ДД/ГГГГ</option>
              </select>
            </div>
          </div>
          <div class="row" style="gap:14px">
            <label class="checkbox"><input type="checkbox" [checked]="tooltips()" (change)="tooltips.set($any($event.target).checked)" /> Подсказки</label>
            <label class="checkbox"><input type="checkbox" [checked]="developerMode()" (change)="developerMode.set($any($event.target).checked)" /> Режим разработчика (ID)</label>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2>Слежение и уведомления</h2>@if (!auth.canTracking()) { <span class="badge badge-amber">Нужно право Tracking</span> }</div>
        <div class="card-body">
          <div class="form-row">
            <div class="field"><label class="label">Допустимое отклонение, минут</label>
              <input class="input" type="number" min="0" max="120" [ngModel]="deviationMinutes()" (ngModelChange)="deviationMinutes.set(+$event)" [disabled]="!auth.canTracking()" />
            </div>
            <div class="field"><label class="label">Неактуальность данных, минут</label>
              <input class="input" type="number" min="1" max="240" [ngModel]="staleMinutes()" (ngModelChange)="staleMinutes.set(+$event)" [disabled]="!auth.canTracking()" />
            </div>
          </div>
          <div class="field"><label class="label">Порог выполнения рейса, % посещённых остановок</label>
            <input class="input" type="number" min="0" max="100" [ngModel]="completionThreshold()" (ngModelChange)="completionThreshold.set(+$event)" [disabled]="!auth.canTracking()" />
          </div>
          <div class="field"><label class="label">Типы уведомлений</label>
            <div class="chips">
              @for (e of eventTypes; track e.bit) {
                <label class="checkbox" style="border:1px solid var(--border);border-radius:999px;padding:4px 10px">
                  <input type="checkbox" [checked]="hasBit(notificationMask(), e.bit)" (change)="toggleNotification(e.bit, $event)" [disabled]="!auth.canTracking()" /> {{ e.label }}
                </label>
              }
            </div>
          </div>
          <label class="checkbox" style="margin-bottom:14px"><input type="checkbox" [checked]="inAppNotifications()" (change)="inAppNotifications.set($any($event.target).checked)" [disabled]="!auth.canTracking()" /> Уведомления в навигационной панели</label>
          <div class="info-box">Настройки слежения сохраняются только при наличии права Tracking в выбранном депо.</div>
          <button class="btn btn-primary" type="button" [disabled]="saving()" (click)="save()">{{ saving() ? 'Сохранение…' : 'Сохранить настройки' }}</button>
        </div>
      </div>
    </div>
  `
})
export class SettingsComponent implements OnInit {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly eventTypes = [
    { bit: 1, label: 'Начало рейса' }, { bit: 32, label: 'Вход в геозону' }, { bit: 128, label: 'Выход из геозоны' },
    { bit: 256, label: 'Пропуск остановки' }, { bit: 2048, label: 'Съезд с линии' }
  ];

  readonly language = signal('ru');
  readonly dateFormat = signal('dd.MM.yyyy');
  readonly tooltips = signal(true);
  readonly developerMode = signal(false);
  readonly deviationMinutes = signal(5);
  readonly staleMinutes = signal(10);
  readonly notificationMask = signal(1 | 32 | 128 | 256 | 2048);
  readonly inAppNotifications = signal(true);
  readonly completionThreshold = signal(20);
  readonly selectedDepotId = signal<number | null>(null);
  readonly saving = signal(false);

  ngOnInit() {
    this.api.getSettings().subscribe({
      next: s => this.apply(s),
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  private apply(s: UserSettings) {
    this.language.set(s.language); this.dateFormat.set(s.dateFormat);
    this.tooltips.set(s.tooltips); this.developerMode.set(s.developerMode);
    this.deviationMinutes.set(s.deviationMinutes); this.staleMinutes.set(s.staleMinutes);
    this.notificationMask.set(s.notificationTypesMask); this.inAppNotifications.set(s.inAppNotifications);
    this.completionThreshold.set(s.completionThresholdPercent);
    this.selectedDepotId.set(s.selectedDepotId ?? this.auth.currentDepot()?.id ?? null);
  }

  selectDepot(id: unknown) {
    if (id === null || id === undefined) return;
    const value = Number(id);
    this.selectedDepotId.set(value);
    this.auth.selectDepot(value);
  }

  hasBit(mask: number, bit: number): boolean { return (mask & bit) !== 0; }
  toggleNotification(bit: number, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    this.notificationMask.update(mask => checked ? (mask | bit) : (mask & ~bit));
  }

  save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.updateSettings({
      language: this.language(), dateFormat: this.dateFormat(), tooltips: this.tooltips(),
      developerMode: this.developerMode(), deviationMinutes: this.deviationMinutes(), staleMinutes: this.staleMinutes(),
      notificationTypesMask: this.notificationMask(), inAppNotifications: this.inAppNotifications(),
      completionThresholdPercent: this.completionThreshold(), selectedDepotId: this.selectedDepotId()
    }).subscribe({
      next: s => {
        this.saving.set(false);
        this.apply(s);
        this.toast.success('Настройки сохранены');
        void this.auth.refreshMe();
      },
      error: err => { this.saving.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  initials(): string {
    const name = this.auth.me()?.name ?? 'Пользователь';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'П';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  roleLabel(role: string | undefined): string {
    return role === 'ServiceAdmin' ? 'Администратор сервиса' : role === 'ChiefDispatcher' ? 'Главный диспетчер' : role === 'Dispatcher' ? 'Диспетчер' : role ?? '';
  }
}
