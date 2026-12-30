import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { ToastService } from '../../core/toast.service';
import { environment } from '../../environments/environment';
import { ApiKeyDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-api-keys',
  standalone: true,
  imports: [FormsModule, DatePipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './api-keys.component.html',
  styleUrl: './api-keys.component.css'
})
export class ApiKeysComponent {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  readonly swagger = `${environment.hubBase}/swagger`;
  readonly permissionOptions = [
    { value: 'depot:admin', label: 'Администратор депо' }, { value: 'stops:create', label: 'Создание остановок' },
    { value: 'stops:edit', label: 'Редактирование остановок' }, { value: 'stops:delete', label: 'Удаление остановок' },
    { value: 'routes:view', label: 'Просмотр маршрутов' }, { value: 'routes:edit', label: 'Редактирование маршрутов' },
    { value: 'objects:bind', label: 'Привязка объектов' }, { value: 'trips', label: 'Рейсы' },
    { value: 'tracking', label: 'Слежение и отчёты' }, { value: 'schemes', label: 'Схемы действия' }
  ];

  readonly keys = signal<ApiKeyDto[]>([]);
  readonly loading = signal(false);
  readonly description = signal('');
  readonly selectedPermissions = signal<Set<string>>(new Set());
  readonly creating = signal(false);
  readonly newToken = signal<string | null>(null);

  constructor() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.getApiKeys().subscribe({
      next: list => { this.keys.set(list); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  togglePermission(value: string, event: Event) {
    const set = new Set(this.selectedPermissions());
    if ((event.target as HTMLInputElement).checked) set.add(value); else set.delete(value);
    this.selectedPermissions.set(set);
  }

  create() {
    if (this.creating()) return;
    this.creating.set(true);
    this.api.createApiKey({ description: this.description().trim() || 'API-ключ', permissions: [...this.selectedPermissions()] }).subscribe({
      next: result => {
        this.creating.set(false);
        this.newToken.set(result.token);
        this.description.set('');
        this.selectedPermissions.set(new Set());
        this.toast.success('Ключ создан');
        this.load();
      },
      error: err => { this.creating.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  remove(k: ApiKeyDto) {
    if (!window.confirm(`Удалить ключ «${k.description}»?`)) return;
    this.api.deleteApiKey(k.id).subscribe({
      next: () => { this.toast.success('Ключ удалён'); this.load(); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  copy(text: string) {
    void navigator.clipboard.writeText(text).then(() => this.toast.success('Скопировано'))
      .catch(() => this.toast.warning('Не удалось скопировать, выделите токен вручную'));
  }

  permissionLabel(value: string): string {
    return this.permissionOptions.find(p => p.value === value)?.label ?? value;
  }
}
