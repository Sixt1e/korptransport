import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { environment } from '../../environments/environment';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, IconComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="login-page">
      <section class="login-hero">
        <div class="login-brand">
          <div class="brand-mark" style="width:48px;height:48px;font-size:18px">КТ</div>
          <div>
            <div style="font-weight:800;font-size:18px;color:#fff">КорпТранспорт</div>
            <div style="font-size:11px;color:#94a3b8;letter-spacing:.08em;text-transform:uppercase">NimBus-совместимая платформа</div>
          </div>
        </div>
        <div class="login-hero-text">
          <div class="eyebrow">Диспетчеризация пассажирского транспорта</div>
          <h1>Планирование, рейсы и контроль<br />в одном окне</h1>
          <p>Маршруты и расписания, выпуски, онлайн-слежение за выполнением рейсов, отчёты и публичный локатор для пассажиров.</p>
        </div>
        <div class="login-features">
          <div class="login-feature"><span class="feature-icon"><app-icon name="tracking" [size]="18" /></span><div><b>Онлайн 2.0</b><div>Слежение, отклонения от расписания, уведомления</div></div></div>
          <div class="login-feature"><span class="feature-icon"><app-icon name="routes" [size]="18" /></span><div><b>Маршруты и выпуски</b><div>Расписания, кольца, схемы действия, группы маршрутов</div></div></div>
          <div class="login-feature"><span class="feature-icon"><app-icon name="reports" [size]="18" /></span><div><b>Отчёты и локатор</b><div>CSV/XLSX, карта рейса, публичные ссылки</div></div></div>
        </div>
        <div class="login-foot">Демо-стенд · .NET 9 + PostgreSQL + Angular · симулятор GlonassSoft</div>
      </section>

      <section class="login-form-wrap">
        <div class="login-card">
          <div class="eyebrow" style="color:var(--primary)">Добро пожаловать</div>
          <h1 style="font-size:28px;margin-bottom:6px">Вход в систему</h1>
          <p class="muted" style="margin-top:0;margin-bottom:24px">Используйте учётную запись диспетчера или администратора депо.</p>

          <form (ngSubmit)="submit()">
            <div class="field">
              <label class="label" for="login">Логин</label>
              <input id="login" class="input" name="login" [(ngModel)]="credentials.login" autocomplete="username" placeholder="spb" />
            </div>
            <div class="field">
              <label class="label" for="password">Пароль</label>
              <input id="password" class="input" name="password" type="password" [(ngModel)]="credentials.password" autocomplete="current-password" placeholder="••••••••" />
            </div>
            @if (error()) {
              <div class="login-error">{{ error() }}</div>
            }
            <button type="submit" class="btn btn-primary" style="width:100%;padding:11px 16px;margin-top:6px" [disabled]="loading()">
              {{ loading() ? 'Входим…' : 'Войти' }}
            </button>
          </form>

          <div class="demo-divider"><span>демо-доступы</span></div>
          <div class="demo-buttons">
            <button type="button" class="demo-btn" (click)="demo('spb','spb123')">
              <b>Главный диспетчер</b><span>spb / spb123</span>
            </button>
            <button type="button" class="demo-btn" (click)="demo('dispatcher','dispatcher123')">
              <b>Диспетчер</b><span>dispatcher / dispatcher123</span>
            </button>
            <button type="button" class="demo-btn" (click)="demo('admin','admin123')">
              <b>Администратор сервиса</b><span>admin / admin123</span>
            </button>
          </div>
          <div class="tiny muted" style="margin-top:18px;line-height:1.5">
            API-документация: <a [href]="swagger" target="_blank" rel="noopener">Swagger UI</a><br />
            Публичный локатор: <a routerLink="/locator/spb-center" style="pointer-events:auto">/locator/spb-center</a>
          </div>
        </div>
      </section>
    </div>
  `,
  styles: [`
    .login-page { min-height: 100vh; display: grid; grid-template-columns: 1.05fr 1fr; background: #f6f8fc; }
    .login-hero { background: radial-gradient(1200px 600px at 20% 10%, #1d4ed8 0%, #0b1220 55%, #060b16 100%); color: #fff; padding: 44px 52px; display: flex; flex-direction: column; position: relative; overflow: hidden; }
    .login-hero::after { content: ""; position: absolute; width: 620px; height: 620px; right: -260px; bottom: -320px; border-radius: 50%; background: radial-gradient(circle, rgba(14,165,164,.35), transparent 65%); }
    .login-brand { display: flex; align-items: center; gap: 14px; position: relative; z-index: 1; }
    .login-hero-text { margin-top: auto; position: relative; z-index: 1; max-width: 560px; }
    .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #7dd3fc; margin-bottom: 12px; }
    .login-hero h1 { font-size: 40px; line-height: 1.08; margin: 0 0 16px; letter-spacing: -0.04em; }
    .login-hero p { color: #b6c4dc; font-size: 15px; line-height: 1.55; margin: 0; }
    .login-features { display: grid; gap: 14px; margin: 34px 0; position: relative; z-index: 1; max-width: 520px; }
    .login-feature { display: flex; gap: 13px; align-items: flex-start; }
    .feature-icon { width: 38px; height: 38px; border-radius: 11px; display: grid; place-items: center; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.1); color: #7dd3fc; flex: none; }
    .login-feature b { display: block; font-size: 13px; color: #fff; }
    .login-feature div div { color: #94a3b8; font-size: 12px; margin-top: 2px; }
    .login-foot { position: relative; z-index: 1; color: #64748b; font-size: 11px; margin-top: 10px; }
    .login-form-wrap { display: flex; align-items: center; justify-content: center; padding: 40px; background: #f6f8fc; }
    .login-card { width: 100%; max-width: 430px; background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 34px 34px 28px; box-shadow: 0 30px 80px rgba(15,23,42,.10); }
    .login-error { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 9px 11px; font-size: 12px; margin-bottom: 10px; }
    .demo-divider { display: flex; align-items: center; gap: 12px; color: #94a3b8; font-size: 11px; margin: 22px 0 12px; text-transform: uppercase; letter-spacing: .06em; }
    .demo-divider::before, .demo-divider::after { content: ""; height: 1px; background: #e2e8f0; flex: 1; }
    .demo-buttons { display: grid; gap: 8px; }
    .demo-btn { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; cursor: pointer; text-align: left; transition: all .15s; }
    .demo-btn:hover { border-color: #2563eb; background: #f8fbff; }
    .demo-btn b { font-size: 12px; color: #0f172a; }
    .demo-btn span { font-size: 11px; color: #64748b; font-family: ui-monospace, monospace; }
    @media (max-width: 980px) {
      .login-page { grid-template-columns: 1fr; }
      .login-hero { padding: 28px 24px 34px; min-height: 320px; }
      .login-hero h1 { font-size: 30px; }
      .login-features { display: none; }
      .login-hero-text { margin-top: 34px; }
      .login-form-wrap { padding: 22px 16px 40px; }
      .login-card { padding: 26px 22px 22px; }
    }
  `]
})
export class LoginComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly loading = signal(false);
  readonly error = signal('');
  readonly swagger = `${environment.hubBase}/swagger`;
  credentials = { login: 'spb', password: 'spb123' };

  async ngOnInit() {
    if (this.auth.hasToken()) {
      await this.auth.loadMe();
      if (this.auth.me()) await this.router.navigate(['/overview']);
    }
  }

  async submit() {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      await this.auth.login(this.credentials.login.trim(), this.credentials.password);
      await this.router.navigate(['/overview']);
    } catch (err) {
      const message = this.toast.fromError(err);
      this.error.set(message);
    } finally {
      this.loading.set(false);
    }
  }

  demo(login: string, password: string) {
    this.credentials = { login, password };
    void this.submit();
  }
}
