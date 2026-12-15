import { ApplicationConfig, ErrorHandler, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withNavigationErrorHandler } from '@angular/router';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth/auth.interceptor';
import { logInterceptor } from './core/log.interceptor';
import { reloadOnStaleChunk } from './core/chunk-reload';
import { AuthService } from './core/auth/auth.service';
import { AppErrorHandler } from './core/app-error-handler';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: AppErrorHandler }, // Lesson 2.1: which component failed, and which @boundary caught it
    provideRouter(routes, withComponentInputBinding(), withNavigationErrorHandler(reloadOnStaleChunk)), // params → input() · a stale lazy file → reload once
    provideHttpClient(withInterceptors([logInterceptor, authInterceptor])),   // every request passes the auth interceptor
    provideAppInitializer(() => inject(AuthService).restore()), // the app waits until a saved session is checked
  ],
};
