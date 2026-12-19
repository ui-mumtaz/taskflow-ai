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

/** Lesson 3.2: our AI server. It reads your tasks WITH your token, so it gets the token too.
 *  AI 6.3: from the environment too: '/ai' (proxy or same server) or a full address (the app on GitHub Pages). */
export const AI = environment.aiUrl;

/** True for /api, /ai and what's under them, never for another site (and not for /apix). */
export function isOurApi(url: string): boolean {
  return [API, AI].some((base) => url === base || url.startsWith(base + '/'));
}
