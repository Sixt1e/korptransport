import { Routes } from '@angular/router';
import { adminGuard, authGuard, routesGuard, schemesGuard, trackingGuard, tripsGuard } from './core/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login.component').then(m => m.LoginComponent)
  },
  {
    path: 'locator/:token',
    loadComponent: () => import('./pages/locator/locator.component').then(m => m.LocatorComponent)
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell/shell.component').then(m => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      { path: 'overview', loadComponent: () => import('./pages/overview/overview.component').then(m => m.OverviewComponent) },
      { path: 'stops', loadComponent: () => import('./pages/stops/stops.component').then(m => m.StopsComponent) },
      { path: 'routes', canActivate: [routesGuard], loadComponent: () => import('./pages/routes/routes-list.component').then(m => m.RoutesListComponent) },
      { path: 'routes/:id', canActivate: [routesGuard], loadComponent: () => import('./pages/routes/route-editor.component').then(m => m.RouteEditorComponent) },
      { path: 'trips', canActivate: [tripsGuard], loadComponent: () => import('./pages/trips/trips.component').then(m => m.TripsComponent) },
      { path: 'tracking', canActivate: [trackingGuard], loadComponent: () => import('./pages/tracking/tracking.component').then(m => m.TrackingComponent) },
      { path: 'reports', canActivate: [trackingGuard], loadComponent: () => import('./pages/reports/reports.component').then(m => m.ReportsComponent) },
      { path: 'admin', canActivate: [adminGuard], loadComponent: () => import('./pages/admin/admin.component').then(m => m.AdminComponent) },
      { path: 'schemes', canActivate: [schemesGuard], loadComponent: () => import('./pages/schemes/schemes.component').then(m => m.SchemesComponent) },
      { path: 'api-keys', loadComponent: () => import('./pages/api-keys/api-keys.component').then(m => m.ApiKeysComponent) },
      { path: 'settings', loadComponent: () => import('./pages/settings/settings.component').then(m => m.SettingsComponent) },
      { path: 'docs', loadComponent: () => import('./pages/docs/docs.component').then(m => m.DocsComponent) }
    ]
  },
  { path: '**', redirectTo: '' }
];
