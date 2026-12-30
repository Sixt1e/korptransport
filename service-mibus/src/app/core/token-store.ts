import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class TokenStore {
  private readonly accessKey = 'ct_access';
  private readonly refreshKey = 'ct_refresh';

  readonly access = signal<string | null>(this.read(this.accessKey));
  readonly refresh = signal<string | null>(this.read(this.refreshKey));

  set(access: string, refresh: string) {
    this.access.set(access);
    this.refresh.set(refresh);
    this.write(this.accessKey, access);
    this.write(this.refreshKey, refresh);
  }

  clear() {
    this.access.set(null);
    this.refresh.set(null);
    this.remove(this.accessKey);
    this.remove(this.refreshKey);
  }

  private read(key: string): string | null {
    try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); } catch { return null; }
  }
  private write(key: string, value: string) {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value); } catch { /* ignore */ }
  }
  private remove(key: string) {
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); } catch { /* ignore */ }
  }
}
