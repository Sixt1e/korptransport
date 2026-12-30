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
  templateUrl: './schemes.component.html',
  styleUrl: './schemes.component.css'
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
