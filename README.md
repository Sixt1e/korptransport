# КорпТранспорт

Информационная система планирования, диспетчеризации и контроля выполнения рейсов пассажирского транспорта.
Техническое задание: [`docs/ТЗ КорпТранспорт.docx`](docs/ТЗ%20КорпТранспорт.docx) (текст: [`docs/ТЗ КорпТранспорт (текст).txt`](docs/ТЗ%20КорпТранспорт%20(текст).txt)).

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/sixt1e/korptransport)

> **Живой просмотр в GitHub:** нажмите «Open in GitHub Codespaces». Codespaces соберёт `docker-compose.yml`, поднимет PostgreSQL + API + Angular и откроет предпросмотр порта `8080`. Первый запуск занимает несколько минут. Для общего доступа репозиторий должен быть публичным.

![Обзор](docs/screenshots/overview.png)

## Что реализовано

- **Обзор депо** — остановки по типам, маршруты, рейсы, слежение с кольцевой диаграммой.
- **Остановки** — CRUD, круг/полигон, карта Leaflet, участие в маршрутах, KML/KMZ импорт и экспорт, массовое удаление, запрет удаления первой/последней остановки.
- **Маршруты** — список, типы, копирование, включение/выключение, массовые операции, привязка объектов.
- **Редактор маршрута** — вкладки «Остановки», «Расписания», «Объекты», «Свойства», кольцевой маршрут, замена/добавление/изъятие остановок.
- **Расписания** — матрица «остановки × расписания», редактирование времени, схемы действия, объекты, копирование, массовое изменение, валидация, относительные расписания.
- **Выпуски / комплексные маршруты** — группировка маршрутов по номеру и типу, цепочки расписаний, назначение объекта.
- **Рейсы** — генерация по расписаниям и схемам, группировка по маршрутам/объектам/выпускам, фильтры, назначение объекта, отмена/восстановление, карточка рейса с остановками и событиями.
- **Слежение Online 2.0** — геозоны, вход/выход, пропуски, отклонения, активные рейсы, линейная схема, SignalR, карта, уведомления.
- **Отчёты** — базовый, детализированный, по комплексному маршруту, по группе маршрутов/объектов, CSV/XLSX, карта рейса с треком.
- **Локатор** — публичные ссылки, остановки, маршруты, ближайшее/следующее прибытие, ТС, обновление каждые 3 секунды, шаринг через URL (`?route=…`, `?stop=…`).
- **Администрирование** — активация депо, матрица прав, группы маршрутов, настройки депо, ссылки локатора, webhook-уведомления, GTFS export/import.
- **Схемы действия** — неактивные дни недели, сезон, исключения-праздники.
- **Ключи API**, **настройки пользователя**, **документация**.

![Слежение](docs/screenshots/tracking.png)
![Локатор](docs/screenshots/locator.png)

## Технологии

| Слой | Технологии |
|---|---|
| Backend | .NET 9, ASP.NET Core Minimal APIs, EF Core 9, PostgreSQL 16 |
| Реалтайм / API | SignalR, JWT access/refresh, API-ключи `X-Api-Key`, OpenAPI/Swagger |
| Frontend | Angular 21, TypeScript, Leaflet, SignalR client |
| Фоновая обработка | `BackgroundService` (планировщик рейсов + симулятор телематики) |
| Телематика | `ITelemetryProvider`; в демо-режиме — `SimulatedTelemetryProvider` + симулятор GlonassSoft |

## Структура

```
korptransport/
├─ backend/CorpTransport.Api/      # ASP.NET Core API, EF Core, SignalR
├─ service-mibus/                  # Angular SPA
├─ deploy/                         # Dockerfile web + nginx
├─ .devcontainer/                  # GitHub Codespaces
├─ docker-compose.yml              # PostgreSQL + API + web
├─ Korptransport.sln               # решение Visual Studio
├─ docs/                           # ТЗ, скриншоты
└─ README.md
```

## Запуск и просмотр

### Вариант 1 — GitHub Codespaces (без установки)

Нажмите кнопку **Open in GitHub Codespaces** вверху страницы. Codespaces соберёт `docker-compose.yml`, поднимет PostgreSQL + API + Angular и откроет предпросмотр порта `8080`.

После старта доступны:

- приложение — предпросмотр порта `8080`;
- Swagger — `/swagger` на том же адресе;
- локатор — `/locator/spb-center` на том же адресе.

Первый запуск занимает несколько минут. Для общего доступа репозиторий должен быть публичным.

### Вариант 2 — Docker Compose на своём сервере

Требуется Docker с плагином Compose.

```bash
docker compose up -d --build
```

Приложение, Swagger и локатор становятся доступны на порту `8080` вашего сервера:

- приложение — `/`;
- Swagger — `/swagger`;
- локатор — `/locator/spb-center`.

Первый старт создаёт базу и демо-данные автоматически. Остановка и очистка:

```bash
docker compose down
docker compose down -v   # удалить и данные PostgreSQL
```

Пароли и JWT-ключ для сервера задаются переменными окружения:

```bash
POSTGRES_PASSWORD=... JWT_KEY=... docker compose up -d --build
```

Для постоянного домена укажите `POSTGRES_PASSWORD` и `JWT_KEY` в `.env` рядом с `docker-compose.yml`, откройте порт `8080` или поставьте перед ним nginx/Cloudflare с HTTPS.

### Вариант 3 — локальный запуск для разработки

Требования: .NET 9 SDK, Node.js 22+, PostgreSQL 16.

**1. База данных.** Строка подключения находится в `backend/CorpTransport.Api/appsettings.json`:

```json
"Default": "Host=127.0.0.1;Port=5432;Database=korptransport;Username=postgres;Password=postgres"
```

Схема создаётся при первом запуске (`EnsureCreated`), демо-данные загружаются автоматически. Если нужна чистая демо-база — удалите базу `korptransport` и перезапустите API. Затем при необходимости можно перейти на EF-миграции вместо `EnsureCreated`.

**2. Backend и frontend вместе.**

```bash
cd backend/CorpTransport.Api
dotnet restore
dotnet run --launch-profile http
```

Профиль `http` подключает `Microsoft.AspNetCore.SpaProxy` и сам выполняет `npm start` в `service-mibus`: API поднимается на `http://127.0.0.1:58100`, Angular — на `http://localhost:4200`, браузер открывается автоматически.

В Visual Studio откройте `Korptransport.sln`, выберите `CorpTransport.Api` как запускаемый проект и нажмите `F5`. Не открывайте корневую папку через «Открыть папку» — это Folder View, в нём нет запускаемых .NET-проектов.

Только backend (без Angular):

```bash
dotnet run --no-launch-profile --urls http://127.0.0.1:58100
```

Swagger доступен по пути `/swagger`, health — по путям `/health/live` и `/health/ready` на адресе API.

**3. Frontend отдельно.** Обычно он уже запущен вместе с backend через `F5`/`--launch-profile http`. Отдельный запуск нужен, если backend работает с `--no-launch-profile` или вы меняете только интерфейс:

```bash
cd service-mibus
npm install
npm start
```

Откройте адрес, который выведет Angular (по умолчанию порт `4200`). Фронтенд использует относительные пути `/api/v1` и `/hubs`; в dev-режиме их проксирует `proxy.conf.json` на API, в production то же самое делает nginx из `deploy/nginx.conf`. Поэтому адрес API не зашит в сборку — приложение можно ставить за любой домен.

> Локальные адреса работают только на вашей машине. Чтобы демо открывалось у других людей, используйте Codespaces или развёртывание через Docker Compose на публичном сервере.

## GitHub Pages

GitHub Pages — это статический хостинг. Он **не запустит** .NET API и PostgreSQL. Для этого проекта используйте один из вариантов:

- **GitHub Codespaces** (кнопка выше) — запускает весь стек и даёт предпросмотр;
- **Docker Compose** на VPS/Render/Railway;
- **GitHub Pages + внешний API** — Pages только для фронтенда, backend отдельно.

## Демо-доступы

| Роль | Логин | Пароль |
|---|---|---|
| Главный диспетчер / администратор депо | `spb` | `spb123` |
| Диспетчер | `dispatcher` | `dispatcher123` |
| Администратор сервиса | `admin` | `admin123` |

Локатор доступен по пути `/locator/spb-center` на адресе, где запущено приложение (Codespaces, Docker или ваш домен).

## Архитектура

- **Аутентификация**: JWT access/refresh, роли `ServiceAdmin`, `ChiefDispatcher`, `Dispatcher`, права уровня депо (`DepotAdmin`, `Schemes`, `Stops*`, `Routes*`, `ObjectsBind`, `Trips`, `Tracking`), зависимые права и ограничение по группе маршрутов.
- **Рейсы**: генератор создаёт рейсы на день по включённым маршрутам, расписаниям и активным схемам действия. Автоназначение объектов учитывает отсутствие пересечений по времени. Манипуляции ограничены ближайшими 7 днями.
- **Слежение**: симулятор подаёт `TelemetryMessage` в тот же конвейер, что и реальный провайдер; `TripTrackingService` проверяет геозоны (круг/полигон), пишет `trip_events` и `trip_stops`, считает отклонения, создаёт in-app и webhook-уведомления, транслирует обновления в SignalR.
- **Кэш и фоновые задачи**: `IMemoryCache` зарегистрирован как задел под кэширование справочников; активные рейсы и симулятор телематики обслуживает `BackgroundService`, генерация рейсов выполняется при старте, при включении маршрута и по запросу.
- **Очереди уведомлений**: webhook-отправка вынесена в `WebhookService` (без гарантированной повторной доставки в демо-режиме).
- **Адаптер телематики**: `Services/Telemetry/ITelemetryProvider.cs`. Сейчас подключён `SimulatedTelemetryProvider`; `GlonassSoftTelemetryProvider` — заготовка для реального API (в ТЗ отдельно указано, что контракт GlonassSoft требует уточнения).

## Основные API-группы

`/api/v1/auth`, `/accounts`, `/depots`, `/stops`, `/routes`, `/schedules`, `/complex-routes`, `/releases`, `/trips`, `/tracking`, `/notifications`, `/reports`, `/locator`, `/action-schemes`, `/gtfs`, `/api-keys`, `/users/me`, `/objects`, `/dashboard`.

## Ограничения демо-версии

- Вместо GlonassSoft используется симулятор (объекты, маршруты и геозоны — демо-данные Санкт-Петербурга).
- Прокладка маршрутов — по прямой между остановками; расчёт времени расписания — по расстоянию (вместо Gurtam Maps).
- KML-точки импортируются как круги, полигоны поддерживаются; кластеризация остановок на карте не подключена.
- GTFS импорт/экспорт базовый; часть сервисных календарей и исключений GTFS нормализуется в схемы действия.
- Печатная форма блока рейсов в SPA не сделана (API `/trips/{id}/print` возвращает данные).
- Ручная корректировка сегментов маршрута есть в API, но не в UI.
- OAuth2/OIDC не подключался; используется собственная JWT-авторизация.
- Схема БД создаётся через `EnsureCreated`; для продакшена рекомендуется перейти на EF Core Migrations.
- Основные операции проверены в браузере (Chrome) и через API/Swagger; GTFS confirm, KML confirm и редактирование сегментов маршрута в UI не проверялись.

## Скриншоты

- [Обзор](docs/screenshots/overview.png)
- [Остановки](docs/screenshots/stops.png)
- [Слежение](docs/screenshots/tracking.png)
- [Локатор](docs/screenshots/locator.png)
- [Вход](docs/screenshots/login.png)
