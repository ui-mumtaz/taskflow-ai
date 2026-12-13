import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** A user, and a token that works (after a refresh, if needed)? */
async function hasSession(auth: AuthService): Promise<boolean> {
  if (!auth.isLoggedIn()) return false;
  if (await auth.ensureToken()) return true;
  auth.logout();
  return false;
}

/** Logged-in users only; otherwise → /login?returnUrl=… */
export const authGuard: CanActivateFn = async (_route, state) => {
  const router = inject(Router);
  return (await hasSession(inject(AuthService))) ? true : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** The login page: someone already logged in goes where they were heading. */
export const guestGuard: CanActivateFn = async (route) => {
  const router = inject(Router);
  if (!(await hasSession(inject(AuthService)))) return true;
  return router.parseUrl(route.queryParamMap.get('returnUrl') ?? '/tasks');
};
