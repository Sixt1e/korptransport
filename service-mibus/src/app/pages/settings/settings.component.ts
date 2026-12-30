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
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.css'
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
