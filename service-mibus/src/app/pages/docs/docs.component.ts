import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../environments/environment';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-docs',
  standalone: true,
  imports: [RouterLink, IconComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Документация</h1>
        <p>КорпТранспорт — аналог NimBus: планирование, диспетчеризация и контроль выполнения рейсов пассажирского транспорта.</p>
      </div>
    </div>

    <div class="grid grid-2" style="align-items:start">
      <div class="card card-pad">
        <h2>Архитектура</h2>
        <div class="divider"></div>
        <div class="stack">
          <div class="row"><span class="badge badge-blue">Backend</span><span>.NET 9 · ASP.NET Core Web API · EF Core 9 · PostgreSQL 16</span></div>
          <div class="row"><span class="badge badge-green">Frontend</span><span>Angular 21 · TypeScript · Leaflet · SignalR</span></div>
          <div class="row"><span class="badge badge-violet">Телематика</span><span>адаптер GlonassSoft; в демо-режиме — симулятор, который подаёт сообщения через тот же конвейер слежения</span></div>
          <div class="row"><span class="badge badge-amber">Реальное время</span><span>SignalR-хабы <code>/hubs/tracking</code> и <code>/hubs/locator</code></span></div>
          <div class="row"><span class="badge badge-slate">Аутентификация</span><span>JWT access/refresh, API-ключи <code>X-Api-Key</code>, RBAC по правам депо</span></div>
        </div>
      </div>

      <div class="card card-pad">
        <h2>Реализованные разделы</h2>
        <div class="divider"></div>
        <ul style="margin:0;padding-left:18px;line-height:1.9;color:var(--muted)">
          <li>Обзор депо: остановки по типам, маршруты, рейсы, слежение с кольцевой диаграммой</li>
          <li>Остановки: CRUD, круг/полигон, карта, KML/KMZ импорт и экспорт, массовое удаление</li>
          <li>Маршруты: остановки, расписания-матрица, объекты, кольцо, копирование, свойства</li>
          <li>Расписания: по времени и относительные, копирование, массовое редактирование</li>
          <li>Выпуски: комплексные маршруты, цепочки расписаний, назначение объекта</li>
          <li>Рейсы: генерация, группировка, объекты, отмена/восстановление, карточка рейса</li>
          <li>Слежение: Online 2.0, геозоны, отклонения, события, линейная схема, SignalR</li>
          <li>Отчёты: базовый, детализированный, по комплексному маршруту/группам, CSV/XLSX, карта с треком</li>
          <li>Локатор: публичные ссылки, остановки, маршруты, время прибытия, ТС</li>
          <li>Администрирование: активация, права, группы маршрутов, настройки, локатор, webhook, GTFS</li>
          <li>Схемы действия, API-ключи, настройки пользователя</li>
        </ul>
      </div>

      <div class="card card-pad">
        <h2>Полезные ссылки</h2>
        <div class="divider"></div>
        <div class="stack">
          <a class="btn btn-soft" [href]="swagger" target="_blank" rel="noopener"><app-icon name="reports" /> Swagger UI / OpenAPI</a>
          <a class="btn btn-soft" routerLink="/locator/spb-center"><app-icon name="tracking" /> Демо-локатор «Онлайн-табло центра»</a>
          <a class="btn btn-soft" routerLink="/api-keys"><app-icon name="keys" /> Ключи API</a>
          <a class="btn btn-soft" routerLink="/settings"><app-icon name="settings" /> Настройки слежения</a>
        </div>
      </div>

      <div class="card card-pad">
        <h2>Демо-доступы</h2>
        <div class="divider"></div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Роль</th><th>Логин</th><th>Пароль</th></tr></thead>
            <tbody>
              <tr><td>Главный диспетчер / администратор депо</td><td><code>spb</code></td><td><code>spb123</code></td></tr>
              <tr><td>Диспетчер</td><td><code>dispatcher</code></td><td><code>dispatcher123</code></td></tr>
              <tr><td>Администратор сервиса</td><td><code>admin</code></td><td><code>admin123</code></td></tr>
            </tbody>
          </table>
        </div>
        <div class="info-box" style="margin-top:12px">ТЗ: «КорпТранспорт (аналог NimBus)», файл <code>docs/ТЗ КорпТранспорт.docx</code> в рабочей папке проекта.</div>
      </div>
    </div>
  `
})
export class DocsComponent {
  readonly swagger = `${environment.hubBase}/swagger`;
}
