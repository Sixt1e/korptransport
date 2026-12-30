import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ApiService } from '../../core/api.service';
import { ToastService } from '../../core/toast.service';
import { NotificationDto } from '../../core/models';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, IconComponent, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-shell">
      <aside class="sidebar" [class.open]="sidebarOpen()">
        <div class="sidebar-brand">
          <div class="brand-mark">КТ</div>
          <div>
            <div class="brand-name">КорпТранспорт</div>
            <div class="brand-sub">диспетчеризация</div>
          </div>
        </div>

        <div class="sidebar-section">
          <div class="sidebar-label">Мониторинг</div>
          <a class="nav-link" routerLink="/overview" routerLinkActive="active" (click)="closeSidebar()">
            <app-icon name="overview" /> Обзор
          </a>
          <a class="nav-link" routerLink="/stops" routerLinkActive="active" (click)="closeSidebar()">
            <app-icon name="stops" /> Остановки
          </a>
          @if (auth.canRoutes()) {
            <a class="nav-link" routerLink="/routes" routerLinkActive="active" (click)="closeSidebar()">
              <app-icon name="routes" /> Маршруты
            </a>
          }
          @if (auth.canTrips()) {
            <a class="nav-link" routerLink="/trips" routerLinkActive="active" (click)="closeSidebar()">
              <app-icon name="trips" /> Рейсы
            </a>
          }
          @if (auth.canTracking()) {
            <a class="nav-link" routerLink="/tracking" routerLinkActive="active" (click)="closeSidebar()">
              <app-icon name="tracking" /> Слежение
            </a>
            <a class="nav-link" routerLink="/reports" routerLinkActive="active" (click)="closeSidebar()">
              <app-icon name="reports" /> Отчёты
            </a>
          }
        </div>

        <div class="sidebar-section">
          <div class="sidebar-label">{{ secondaryLabel() }}</div>
          @if (auth.canAdmin()) {
            <a class="nav-link" routerLink="/admin" routerLinkActive="active" (click)="closeSidebar()">
              <app-icon name="admin" /> Настройки депо
            </a>
          }
          @if (auth.canSchemes()) {
            <a class="nav-link" routerLink="/schemes" routerLinkActive="active" (click)="closeSidebar()">
              <app-icon name="schemes" /> Схемы действия
            </a>
          }
          <a class="nav-link" routerLink="/api-keys" routerLinkActive="active" (click)="closeSidebar()">
            <app-icon name="keys" /> Ключи API
          </a>
          <a class="nav-link" routerLink="/settings" routerLinkActive="active" (click)="closeSidebar()">
            <app-icon name="settings" /> Настройки
          </a>
          <a class="nav-link" routerLink="/docs" routerLinkActive="active" (click)="closeSidebar()">
            <app-icon name="reports" /> Документация
          </a>
        </div>

        <div class="sidebar-spacer"></div>
        <div class="sidebar-footer">
          <div class="sidebar-user">
            <div class="avatar">{{ initials() }}</div>
            <div style="min-width:0">
              <div class="sidebar-user-name">{{ auth.me()?.name || 'Пользователь' }}</div>
              <div class="sidebar-user-role">{{ roleLabel(auth.me()?.role) }}</div>
            </div>
          </div>
          <button type="button" class="nav-link" style="width:100%;border:0;background:transparent;cursor:pointer" (click)="logout()">
            <app-icon name="logout" /> Выход
          </button>
        </div>
      </aside>

      @if (sidebarOpen()) {
        <div class="sidebar-backdrop" (click)="sidebarOpen.set(false)"></div>
      }

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-title">
            <button type="button" class="btn-icon hide-desktop" (click)="sidebarOpen.set(!sidebarOpen())" aria-label="Меню">
              <app-icon name="menu" [size]="20" />
            </button>
            <span class="dot"></span>
            <span>{{ depotName() }}</span>
          </div>
          <div class="topbar-actions">
            @if (auth.depots().length > 1) {
              <select class="select input-sm hide-mobile" style="width:auto" [value]="auth.selectedDepotId()" (change)="onDepotChange($event)">
                @for (d of auth.depots(); track d.id) {
                  <option [value]="d.id">{{ d.name }}</option>
                }
              </select>
            }
            <button type="button" class="btn-icon" style="position:relative" (click)="toggleNotifications()" aria-label="Уведомления">
              <app-icon name="bell" [size]="19" />
              @if ((auth.me()?.unreadNotifications ?? 0) > 0) {
                <span class="badge badge-red" style="position:absolute;top:-5px;right:-7px;padding:1px 5px;font-size:10px">
                  {{ auth.me()?.unreadNotifications }}
                </span>
              }
            </button>
            <div class="avatar" style="background:#e2e8f0;color:#334155;font-size:11px">{{ initials() }}</div>
          </div>
        </header>

        @if (notificationsOpen()) {
          <div class="notification-panel card">
            <div class="card-header" style="padding:12px 14px">
              <b>Уведомления</b>
              <div class="row">
                <button class="btn btn-ghost btn-sm" (click)="markAllRead()">Прочитать все</button>
                <button class="close-x" (click)="notificationsOpen.set(false)">×</button>
              </div>
            </div>
            <div class="notification-list">
              @if (notifications().length === 0) {
                <div class="empty">Пока нет уведомлений</div>
              }
              @for (n of notifications(); track n.id) {
                <div class="notification-item" [class.unread]="!n.isRead" (click)="markRead(n)">
                  <div class="list-item-title">{{ n.title }} @if (!n.isRead) { <span class="dot-badge" style="background:var(--primary)"></span> }</div>
                  <div class="list-item-sub">{{ n.message }}</div>
                  <div class="tiny muted" style="margin-top:4px">{{ n.createdAtUtc | date:'dd.MM.yyyy HH:mm' }}</div>
                </div>
              }
            </div>
          </div>
        }

        <main class="content">
          <router-outlet />
        </main>
      </div>
    </div>
  `
})
export class ShellComponent implements OnInit {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly sidebarOpen = signal(false);
  readonly notificationsOpen = signal(false);
  readonly notifications = signal<NotificationDto[]>([]);

  readonly depotName = computed(() => {
    const d = this.auth.currentDepot();
    return d ? `${d.name} · онлайн-мониторинг` : 'КорпТранспорт';
  });
  readonly secondaryLabel = computed(() => (this.auth.canAdmin() || this.auth.canSchemes()) ? 'Администрирование' : 'Сервис');
  readonly initials = computed(() => {
    const name = this.auth.me()?.name ?? 'Пользователь';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'П';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  });

  ngOnInit() {
    if (!this.auth.me() && this.auth.hasToken()) void this.auth.loadMe();
  }

  roleLabel(role: string | undefined): string {
    switch (role) {
      case 'ServiceAdmin': return 'Администратор сервиса';
      case 'ChiefDispatcher': return 'Главный диспетчер';
      case 'Dispatcher': return 'Диспетчер';
      default: return role ?? '';
    }
  }

  closeSidebar() { this.sidebarOpen.set(false); }

  onDepotChange(event: Event) {
    const value = Number((event.target as HTMLSelectElement).value);
    if (!Number.isNaN(value)) this.auth.selectDepot(value);
  }

  async logout() { await this.auth.logout(); }

  toggleNotifications() {
    const open = !this.notificationsOpen();
    this.notificationsOpen.set(open);
    if (open) this.loadNotifications();
  }

  loadNotifications() {
    this.api.getNotifications().subscribe({
      next: list => {
        this.notifications.set(list);
        this.auth.setUnread(list.filter(n => !n.isRead).length);
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }

  markRead(n: NotificationDto) {
    if (n.isRead) return;
    this.api.readNotification(n.id).subscribe({
      next: () => {
        this.notifications.update(list => list.map(x => x.id === n.id ? { ...x, isRead: true } : x));
        this.auth.setUnread(this.notifications().filter(x => !x.isRead).length);
      }
    });
  }

  markAllRead() {
    this.api.readAllNotifications().subscribe({
      next: () => {
        this.notifications.update(list => list.map(x => ({ ...x, isRead: true })));
        this.auth.setUnread(0);
      },
      error: err => this.toast.error(this.toast.fromError(err))
    });
  }
}
