import { environment } from '../../../environments/environment';
import { Injectable, signal } from '@angular/core';
import { HttpContextToken } from '@angular/common/http';

/** Per-request flag: `new HttpContext().set(SKIP_AUTH, true)` sends that one request without a token. */
export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);

/** Our own API, from the environment: '/api' (proxy or same server) or a full address (hosting). Only these get the token. */
export const API = environment.apiUrl;

/** Where the token lives: null while nobody is logged in. */
@Injectable({ providedIn: 'root' })
export class TokenStore {
  readonly token = signal<string | null>(null);
}

/** True for /api and /api/…, never for another site (and not for /apix). */
export function isOurApi(url: string): boolean {
  return url === API || url.startsWith(API + '/');
}
