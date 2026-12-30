import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { SchemeDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';
import { ModalComponent } from '../../shared/modal.component';

interface Weekday { bit: number; label: string; }

@Component({
  selector: 'app-schemes',
  standalone: true,
  imports: [FormsModule, IconComponent, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div>
        <h1>Схемы действия</h1>
        <p>Определяют дни активности расписаний. Без схемы расписание работает ежедневно. Настройки дней и сезона применяются ко всем годам.</p>
      </div>
      <button class="btn btn-primary" type="button" (click)="openForm()"><app-icon name="plus" /> Создать схему</button>
    </div>

    <div class="toolbar">
      <div class="search"><input class="input" placeholder="Поиск по имени" [ngModel]="search()" (ngModelChange)="search.set($event)" /></div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Название</th><th>Неактивные дни</th><th>Сезон</th><th>Исключения</th><th>Расписаний</th><th></th></tr></thead>
          <tbody>
            @if (loading()) {
              <tr><td colspan="6"><div class="empty">Загружаем схемы…</div></td></tr>
            } @else {
              @for (s of filtered(); track s.id) {
                <tr>
                  <td><b>{{ s.name }}</b></td>
                  <td>{{ daysText(s.inactiveDaysMask) }}</td>
                  <td>{{ seasonText(s) }}</td>
                  <td>
                    <div class="chips">@for (d of splitDates(s.excludedDates); track d) { <span class="chip">{{ d }}</span> } @empty { <span class="muted small">Нет</span> }</div>
                  </td>
                  <td>{{ s.schedulesCount }}</td>
                  <td class="actions">
                    <button class="btn-icon" type="button" (click)="openForm(s)"><app-icon name="edit" [size]="15" /></button>
                    <button class="btn-icon" type="button" (click)="deleteScheme(s)"><app-icon name="trash" [size]="15" /></button>
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="6"><div class="empty">Схем действия нет</div></td></tr>
              }
            }
          </tbody>
        </table>
      </div>
    </div>

    @if (formOpen()) {
      <app-modal [title]="formId() ? 'Схема действия' : 'Новая схема действия'" (closed)="formOpen.set(false)">
        <div class="field"><label class="label">Имя схемы * (уникально в депо)</label><input class="input" [ngModel]="formName()" (ngModelChange)="formName.set($event)" placeholder="Будни" /></div>
        <div class="field"><label class="label">Дни недели, в которые схема НЕ активна</label>
          <div class="chips">
            @for (d of weekdays; track d.bit) {
              <label class="checkbox" style="border:1px solid var(--border);border-radius:999px;padding:4px 10px">
                <input type="checkbox" [checked]="hasBit(formMask(), d.bit)" (change)="toggleDay(d.bit, $event)" /> {{ d.label }}
              </label>
            }
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label class="label">Начало сезона (MM-DD)</label><input class="input" [ngModel]="formSeasonStart()" (ngModelChange)="formSeasonStart.set($event)" placeholder="06-01" /></div>
          <div class="field"><label class="label">Конец сезона (MM-DD)</label><input class="input" [ngModel]="formSeasonEnd()" (ngModelChange)="formSeasonEnd.set($event)" placeholder="08-31" /></div>
        </div>
        <div class="tiny muted">Если сезон не указан, схема действует круглый год. Если начало больше конца, сезон переходит через год.</div>
        <div class="divider"></div>
        <div class="field"><label class="label">Ручные исключения (праздники)</label>
          <div class="row" style="margin-bottom:8px">
            <input class="input" type="date" style="max-width:180px" [ngModel]="formDate()" (ngModelChange)="formDate.set($event)" />
            <button class="btn btn-sm" type="button" (click)="addDate()">Добавить дату</button>
          </div>
          <div class="chips">@for (d of formExcluded(); track d) { <span class="chip">{{ d }} <button type="button" style="border:0;background:transparent;cursor:pointer;padding:0 0 0 4px" (click)="removeDate(d)">×</button></span> } @empty { <span class="muted small">Исключений нет</span> }</div>
        </div>
        <div class="info-box">Изменения подхватываются всеми расписаниями со схемой. Удаление схемы удаляет все её расписания.</div>
        <div modal-foot>
          <button class="btn btn-ghost" type="button" (click)="formOpen.set(false)">Отмена</button>
          <button class="btn btn-primary" type="button" [disabled]="saving()" (click)="saveForm()">{{ saving() ? 'Сохранение…' : 'Сохранить' }}</button>
        </div>
      </app-modal>
    }
  `
})
export class SchemesComponent {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly schemes = signal<SchemeDto[]>([]);
  readonly loading = signal(false);
  readonly search = signal('');

  readonly formOpen = signal(false);
  readonly formId = signal<number | null>(null);
  readonly formName = signal('');
  readonly formMask = signal(0);
  readonly formSeasonStart = signal('');
  readonly formSeasonEnd = signal('');
  readonly formExcluded = signal<string[]>([]);
  readonly formDate = signal('');
  readonly saving = signal(false);

  readonly weekdays: Weekday[] = [
    { bit: 1, label: 'Пн' }, { bit: 2, label: 'Вт' }, { bit: 4, label: 'Ср' }, { bit: 8, label: 'Чт' },
    { bit: 16, label: 'Пт' }, { bit: 32, label: 'Сб' }, { bit: 64, label: 'Вс' }
  ];

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    return this.schemes().filter(s => !term || s.name.toLowerCase().includes(term));
  });

  constructor() {
    effect(() => {
      const depot = this.auth.currentDepot();
      if (depot) this.load(depot.id);
    });
  }

  load(depotId: number) {
    this.loading.set(true);
    this.api.getSchemes(depotId).subscribe({
      next: list => { this.schemes.set(list); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  openForm(s?: SchemeDto) {
    this.formId.set(s?.id ?? null);
    this.formName.set(s?.name ?? '');
    this.formMask.set(s?.inactiveDaysMask ?? 0);
    this.formSeasonStart.set(s?.seasonStart ?? '');
    this.formSeasonEnd.set(s?.seasonEnd ?? '');
    this.formExcluded.set(this.splitDates(s?.excludedDates ?? ''));
    this.formDate.set('');
    this.formOpen.set(true);
  }

  toggleDay(bit: number, event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    this.formMask.update(mask => checked ? (mask | bit) : (mask & ~bit));
  }

  addDate() {
    const value = this.formDate();
    if (!value) { this.toast.warning('Выберите дату'); return; }
    if (!this.formExcluded().includes(value)) this.formExcluded.update(list => [...list, value].sort());
    this.formDate.set('');
  }
  removeDate(value: string) { this.formExcluded.update(list => list.filter(x => x !== value)); }

  saveForm() {
    const depot = this.auth.currentDepot();
    if (!depot || this.saving()) return;
    if (!this.formName().trim()) { this.toast.warning('Укажите имя схемы'); return; }
    const start = this.formSeasonStart().trim();
    const end = this.formSeasonEnd().trim();
    const regex = /^\d{2}-\d{2}$/;
    if ((start && !regex.test(start)) || (end && !regex.test(end))) { this.toast.warning('Сезон указывайте в формате ММ-ДД'); return; }
    if ((start && !end) || (!start && end)) { this.toast.warning('Укажите и начало, и конец сезона'); return; }
    this.saving.set(true);
    const body = {
      name: this.formName().trim(), inactiveDaysMask: this.formMask(),
      seasonStart: start || null, seasonEnd: end || null, excludedDates: this.formExcluded()
    };
    const id = this.formId();
    const request = id ? this.api.updateScheme(id, body) : this.api.createScheme(depot.id, body);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(id ? 'Схема сохранена' : 'Схема создана');
        this.load(depot.id);
      },
      error: err => { this.saving.set(false); this.toast.error(this.toast.fromError(err)); }
    });
  }

  deleteScheme(s: SchemeDto) {
    if (!window.confirm(`Удалить схему «${s.name}»? Все её расписания (${s.schedulesCount}) будут удалены.`)) return;
    const depot = this.auth.currentDepot();
    this.api.deleteScheme(s.id).subscribe({
      next: () => { this.toast.success('Схема удалена'); if (depot) this.load(depot.id); },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  hasBit(mask: number, bit: number): boolean { return (mask & bit) !== 0; }
  splitDates(csv: string): string[] {
    return (csv || '').split(',').map(x => x.trim()).filter(Boolean);
  }
  daysText(mask: number): string {
    if (mask === 0) return 'Все дни';
    const names = this.weekdays.filter(d => (mask & d.bit) !== 0).map(d => d.label);
    return names.join(', ');
  }
  seasonText(s: SchemeDto): string {
    return s.seasonStart && s.seasonEnd ? `${s.seasonStart} — ${s.seasonEnd}` : 'Круглый год';
  }
}
