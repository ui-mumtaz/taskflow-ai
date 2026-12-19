import { Component, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { FormField, FormRoot, form, required } from '@angular/forms/signals';
import { AuthService } from '../../core/auth/auth.service';
import { messageOf } from '../tasks/task-store';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-login-page',
  imports: [FormField, FormRoot],
  template: `
    <h1 class="text-2xl font-bold">Log in</h1>
    <form class="mt-4 max-w-sm space-y-4" [formRoot]="loginForm" data-testid="login-form">
      <label class="block">
        <span class="text-sm font-medium">Username</span>
        <input [formField]="loginForm.username" autocomplete="username" class="mt-1 w-full rounded-md bg-transparent border border-slate-300 dark:border-slate-700 px-3 py-2" />
      </label>
      <label class="block">
        <span class="text-sm font-medium">Password</span>
        <input type="password" [formField]="loginForm.password" autocomplete="current-password"
               class="mt-1 w-full rounded-md bg-transparent border border-slate-300 dark:border-slate-700 px-3 py-2" />
      </label>
      @for (e of loginForm().errors(); track e.kind) {
        <p class="text-sm text-rose-600" role="alert" data-testid="login-error">{{ e.message }}</p>
      }
      <button class="rounded-md bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
              [disabled]="loginForm().submitting()">
        {{ loginForm().submitting() ? 'Logging in…' : 'Log in' }}
      </button>
    </form>
    @if (demoUsers) {
      <p class="mt-4 text-sm text-slate-500">Demo users: ana / taskflow-ana · ben / taskflow-ben</p>
    }
  `,
})
export default class LoginPage {
  protected readonly demoUsers = environment.demoUsers; // AI 6.3: not on the public site, where these passwords don't work
  readonly returnUrl = input<string>();             // from ?returnUrl=…
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly model = signal({ username: '', password: '' });
  readonly loginForm = form(
    this.model,
    (s) => {
      required(s.username, { message: 'Enter your username.' });
      required(s.password, { message: 'Enter your password.' });
    },
    {
      submission: {
        action: async (field) => {
          try {
            await this.auth.login(this.model().username, this.model().password);
          } catch (e) {
            return { kind: 'server', fieldTree: field, message: messageOf(e, 'Could not log in. Try again.') };
          }
          await this.router.navigateByUrl(this.returnUrl() ?? '/tasks');
          return undefined;
        },
      },
    },
  );
}
