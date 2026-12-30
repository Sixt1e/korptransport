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
  templateUrl: './login.component.html',
  styleUrl: './login.component.css'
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
