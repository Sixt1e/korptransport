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
  template: `
    <div class="page-head">
      <div>
        <h1>Ключи API</h1>
        <p>Ключ действителен 10 дней с последнего использования. Токен показывается один раз при создании. Документация — <a [href]="swagger" target="_blank" rel="noopener">OpenAPI / Swagger UI</a>.</p>
      </div>
      <button class="btn btn-soft" type="button" (click)="load()"><app-icon name="refresh" /> Обновить</button>
    </div>

    @if (newToken(); as token) {
      <div class="card card-pad" style="margin-bottom:16px;border-color:#86efac;background:#f0fdf4">
        <div class="row between">
          <div>
            <b>Ключ создан. Скопируйте его сейчас — повторно токен не показывается.</b>
            <div class="tiny muted" style="margin-top:4px">Заголовок запроса: X-Api-Key</div>
          </div>
          <button class="btn btn-sm btn-ghost" type="button" (click)="newToken.set(null)">×</button>
        </div>
        <div class="row" style="margin-top:10px">
          <code style="flex:1;padding:9px 10px;border:1px solid #bbf7d0;border-radius:8px;background:#fff;word-break:break-all">{{ token }}</code>
          <button class="btn btn-primary" type="button" (click)="copy(token)">Копировать</button>
        </div>
      </div>
    }

    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>Создать ключ</h2></div>
      <div class="card-body">
        <div class="field"><label class="label">Описание</label><input class="input" [ngModel]="description()" (ngModelChange)="description.set($event)" placeholder="Интеграция с внешней системой" /></div>
        <div class="field"><label class="label">Права доступа</label>
          <div class="chips">
            @for (p of permissionOptions; track p.value) {
              <label class="checkbox" style="border:1px solid var(--border);border-radius:999px;padding:4px 10px">
                <input type="checkbox" [checked]="selectedPermissions().has(p.value)" (change)="togglePermission(p.value, $event)" /> {{ p.label }}
              </label>
            }
          </div>
        </div>
        <button class="btn btn-primary" type="button" [disabled]="creating()" (click)="create()">{{ creating() ? 'Создаём…' : 'Создать ключ' }}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h2>Ключи</h2></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Описание</th><th>Префикс</th><th>Права</th><th>Последнее использование</th><th>Запросов</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            @if (loading()) {
              <tr><td colspan="7"><div class="empty">Загружаем ключи…</div></td></tr>
            } @else {
              @for (k of keys(); track k.id) {
                <tr>
                  <td><b>{{ k.description }}</b></td>
                  <td><code class="small">{{ k.prefix }}…</code></td>
                  <td><div class="chips">@for (p of k.permissions.split(','); track p) { @if (p) { <span class="chip">{{ permissionLabel(p) }}</span> } } @empty { <span class="muted small">—</span> }</div></td>
                  <td class="small">{{ k.lastUsedAtUtc ? (k.lastUsedAtUtc | date:'dd.MM.yyyy HH:mm') : 'Не использовался' }}</td>
                  <td>{{ k.requestCount }}</td>
                  <td><span class="badge" [class.badge-green]="k.isValid" [class.badge-red]="!k.isValid">{{ k.isValid ? 'Действителен' : 'Истёк' }}</span></td>
                  <td class="actions"><button class="btn-icon" type="button" (click)="remove(k)" title="Удалить"><app-icon name="trash" [size]="15" /></button></td>
                </tr>
              } @empty {
                <tr><td colspan="7"><div class="empty">Ключей пока нет</div></td></tr>
              }
            }
          </tbody>
        </table>
      </div>
    </div>
  `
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
