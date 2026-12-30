import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { environment } from '../environments/environment';
import { LoginResponse } from './models';
import { TokenStore } from './token-store';

let refreshPromise: Promise<LoginResponse> | null = null;

async function refreshTokens(refreshToken: string): Promise<LoginResponse> {
  if (!refreshPromise) {
    refreshPromise = fetch(`${environment.apiBase}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken })
    }).then(async response => {
      if (!response.ok) throw new Error('refresh failed');
      return await response.json() as LoginResponse;
    }).finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const tokens = inject(TokenStore);
  const router = inject(Router);
  const isAuthRequest = req.url.endsWith('/auth/login') || req.url.endsWith('/auth/refresh') || req.url.endsWith('/auth/logout');
  const access = tokens.access();
  const authorized = access && !isAuthRequest && !req.headers.has('Authorization')
    ? req.clone({ setHeaders: { Authorization: `Bearer ${access}` } })
    : req;

  return next(authorized).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status !== 401 || isAuthRequest) return throwError(() => error);
      const refresh = tokens.refresh();
      if (!refresh) {
        tokens.clear();
        void router.navigate(['/login']);
        return throwError(() => error);
      }
      return from(refreshTokens(refresh)).pipe(
        switchMap(result => {
          tokens.set(result.accessToken, result.refreshToken);
          return next(req.clone({ setHeaders: { Authorization: `Bearer ${result.accessToken}` } }));
        }),
        catchError(refreshError => {
          tokens.clear();
          void router.navigate(['/login']);
          return throwError(() => refreshError);
        })
      );
    })
  );
};
