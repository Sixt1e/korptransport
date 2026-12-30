import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.hasToken()) return router.parseUrl('/login');
  if (!auth.me()) await auth.loadMe();
  if (!auth.me()) return router.parseUrl('/login');
  return true;
};

const denyUnless = (check: (auth: AuthService) => boolean): CanActivateFn => () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return check(auth) ? true : router.parseUrl('/overview');
};

export const adminGuard = denyUnless(auth => auth.canAdmin());
export const schemesGuard = denyUnless(auth => auth.canSchemes());
export const routesGuard = denyUnless(auth => auth.canRoutes());
export const tripsGuard = denyUnless(auth => auth.canTrips());
export const trackingGuard = denyUnless(auth => auth.canTracking());
