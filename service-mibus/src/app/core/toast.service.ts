import { Injectable, signal } from '@angular/core';

export interface ToastMessage { id: number; text: string; type: 'info' | 'success' | 'error' | 'warning'; }

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly items = signal<ToastMessage[]>([]);
  private next = 1;

  show(text: string, type: ToastMessage['type'] = 'info', duration = 4500) {
    const id = this.next++;
    this.items.update(items => [...items, { id, text, type }]);
    setTimeout(() => this.dismiss(id), duration);
  }
  success(text: string) { this.show(text, 'success'); }
  error(text: string) { this.show(text, 'error', 7000); }
  warning(text: string) { this.show(text, 'warning', 6000); }
  dismiss(id: number) { this.items.update(items => items.filter(x => x.id !== id)); }

  fromError(err: unknown): string {
    const e = err as { error?: { detail?: string; title?: string; message?: string }; message?: string; status?: number };
    if (e?.error?.detail) return e.error.detail;
    if (e?.error?.title) return e.error.title;
    if (e?.error?.message) return e.error.message;
    if (e?.message) return e.message;
    return 'Не удалось выполнить операцию';
  }
}
