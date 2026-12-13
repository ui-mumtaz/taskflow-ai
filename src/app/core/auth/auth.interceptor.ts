import { inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { SKIP_AUTH, TokenStore, isOurApi } from './token-store';

/** Adds the token to our API's requests. A 401 → ONE shared refresh → the request again with the NEW token. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const store = inject(TokenStore);
  const token = store.token();
  if (!token || req.context.get(SKIP_AUTH) || !isOurApi(req.url)) {
    return next(req);
  }
  const auth = inject(AuthService);                  // inject() here, not inside catchError (NG0203)
  const router = inject(Router);
  const authed = req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
  return next(authed).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401) return throwError(() => err);
      const retry = () => next(req.clone({ setHeaders: { Authorization: `Bearer ${store.token()}` } }));
      if (store.token() && store.token() !== token) return retry();   // another request already refreshed
      return from(auth.refresh()).pipe(
        catchError(() => {
          auth.logout();
          router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
          return throwError(() => err);
        }),
        switchMap(retry),
      );
    }),
  );
};
