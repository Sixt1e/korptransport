import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { TokenStore } from './token-store';
import { DepotAccess, Me } from './models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(ApiService);
  private readonly tokens = inject(TokenStore);
  private readonly router = inject(Router);

  readonly me = signal<Me | null>(null);
  readonly selectedDepotId = signal<number | null>(null);
  readonly loading = signal(false);
  readonly hasToken = computed(() => !!this.tokens.access());

  readonly depots = computed(() => this.me()?.depots ?? []);
  readonly currentDepot = computed<DepotAccess | null>(() => {
    const list = this.depots();
    if (list.length === 0) return null;
    return list.find(d => d.id === this.selectedDepotId()) ?? list[0];
  });
  readonly canRoutes = computed(() => {
    const d = this.currentDepot();
    return !!d && (d.routesView || d.routesEdit || d.isAdmin);
  });
  readonly canTrips = computed(() => !!this.currentDepot() && (this.currentDepot()!.trips || this.currentDepot()!.isAdmin));
  readonly canTracking = computed(() => !!this.currentDepot() && (this.currentDepot()!.tracking || this.currentDepot()!.isAdmin));
  readonly canAdmin = computed(() => !!this.currentDepot() && this.currentDepot()!.isAdmin);
  readonly canSchemes = computed(() => !!this.currentDepot() && (this.currentDepot()!.schemes || this.currentDepot()!.isAdmin));
  readonly isServiceAdmin = computed(() => this.me()?.isServiceAdmin ?? false);

  async login(login: string, password: string): Promise<void> {
    const response = await firstValueFrom(this.api.login(login, password));
    this.tokens.set(response.accessToken, response.refreshToken);
    this.applyMe(response.user);
  }

  async loadMe(): Promise<void> {
    if (!this.tokens.access()) return;
    try {
      const me = await firstValueFrom(this.api.me());
      this.applyMe(me);
    } catch {
      this.tokens.clear();
      this.me.set(null);
    }
  }

  private applyMe(me: Me) {
    this.me.set(me);
    const selected = me.settings?.selectedDepotId;
    if (selected && me.depots.some(d => d.id === selected)) {
      this.selectedDepotId.set(selected);
    } else {
      this.selectedDepotId.set(me.depots[0]?.id ?? null);
    }
  }

  selectDepot(id: number) {
    this.selectedDepotId.set(id);
    this.me.update(me => me ? { ...me, settings: { ...me.settings, selectedDepotId: id } } : me);
    this.api.updateSettings({ selectedDepotId: id }).subscribe({ error: () => { /* selection remains local */ } });
  }

  setUnread(count: number) {
    this.me.update(me => me ? { ...me, unreadNotifications: count } : me);
  }

  async refreshMe(): Promise<void> {
    try {
      const me = await firstValueFrom(this.api.me());
      this.me.set(me);
    } catch { /* keep current state */ }
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.api.logout(this.tokens.refresh()));
    } catch { /* ignore */ }
    this.tokens.clear();
    this.me.set(null);
    this.selectedDepotId.set(null);
    await this.router.navigate(['/login']);
  }
}
