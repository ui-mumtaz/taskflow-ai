import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API, SKIP_AUTH, TokenStore } from './token-store';

export interface User {
  id: string;
  name: string;
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

const AUTH = `${API}/auth`;
const KEY = 'taskflow.token';
const REFRESH_KEY = 'taskflow.refresh';

/** The payload of a JWT: the middle part, base64url-encoded JSON. Anyone can read it. */
export function readToken(token: string): { exp: number; iat: number; username: string } {
  const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(part));
}

/** exp is in SECONDS; Date.now() in MILLISECONDS. A token we can't read counts as expired. */
export function isExpired(token: string, now = Date.now()): boolean {
  try {
    return readToken(token).exp * 1000 <= now;
  } catch {
    return true;
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly tokens = inject(TokenStore);

  private readonly _user = signal<User | null>(null);
  readonly user = this._user.asReadonly();
  readonly isLoggedIn = computed(() => this._user() !== null);

  /** POST username + password → tokens → GET /me for the name. Throws on 401. */
  async login(username: string, password: string): Promise<void> {
    const res = await firstValueFrom(this.http.post<Tokens>(`${AUTH}/login`, { username, password }));
    this.saveTokens(res);
    await this.loadUser();
  }

  private refreshing: Promise<void> | null = null;

  /** Trade the refresh token for a new pair. Callers at the same time share ONE request. */
  refresh(): Promise<void> {
    this.refreshing ??= this.refreshOnce().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /**
   * Lesson 6.1: the header for AI calls made with fetch (streamFlow, the title hint). The interceptor only sees HttpClient,
   * so until now those two routes went out without a token, and the AI server answered anyone. Now it meters every user.
   */
  async authHeaders(): Promise<Record<string, string>> {
    if (!(await this.ensureToken())) return {}; // no session: the server answers 401 in our own words
    return { Authorization: `Bearer ${this.tokens.token()}` };
  }

  /** A usable access token? An expired one gets ONE refresh. false = the session is really over. */
  async ensureToken(): Promise<boolean> {
    const token = this.tokens.token();
    if (token && !isExpired(token)) return true;
    try {
      await this.refresh();
      return true;
    } catch {
      return false;
    }
  }

  private async refreshOnce(): Promise<void> {
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    if (!refreshToken) throw new Error('no refresh token');
    const res = await firstValueFrom(
      this.http.post<Tokens>(`${AUTH}/refresh`, { refreshToken }, { context: new HttpContext().set(SKIP_AUTH, true) }),
    );
    this.saveTokens(res);
  }

  /** On app start: a saved session logs the user back in (after a refresh, if needed). */
  async restore(): Promise<void> {
    const saved = localStorage.getItem(KEY);
    if (!saved) return;
    this.tokens.token.set(saved);
    try {
      if (isExpired(saved)) await this.refresh();
      await this.loadUser();
    } catch {
      this.logout();
    }
  }

  logout(): void {
    this._user.set(null);
    this.tokens.token.set(null);
    localStorage.removeItem(KEY);
    localStorage.removeItem(REFRESH_KEY);
  }

  /** For tests: a user without a server. */
  signInAs(user: User): void {
    this._user.set(user);
  }

  private saveTokens(res: Tokens): void {
    this.tokens.token.set(res.accessToken);           // the interceptor sends it from now on
    localStorage.setItem(KEY, res.accessToken);
    localStorage.setItem(REFRESH_KEY, res.refreshToken);
  }

  private async loadUser(): Promise<void> {
    const me = await firstValueFrom(this.http.get<{ id: string; name: string }>(`${AUTH}/me`));
    this._user.set({ id: me.id, name: me.name });
  }
}
