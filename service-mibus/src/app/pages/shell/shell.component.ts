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
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.css'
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
