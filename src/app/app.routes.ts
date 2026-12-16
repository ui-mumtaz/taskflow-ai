import { Routes } from '@angular/router';
import { unsavedChangesGuard } from './features/tasks/unsaved-changes.guard';
import { authGuard, guestGuard } from './core/auth/auth.guards';

export const routes: Routes = [
  { path: '', redirectTo: 'tasks', pathMatch: 'full' },
  { path: 'tasks', loadComponent: () => import('./features/tasks/task-list-page'), title: 'Tasks · TaskFlow',
    canActivate: [authGuard] },
  { path: 'tasks/:id', loadComponent: () => import('./features/tasks/task-detail-page'), title: 'Edit task · TaskFlow',
    canActivate: [authGuard], canDeactivate: [unsavedChangesGuard] },
  { path: 'board', loadComponent: () => import('./features/board/board-page'), title: 'Board · TaskFlow',
    canActivate: [authGuard] },
  { path: 'assistant', loadComponent: () => import('./features/assistant/assistant-page'), title: 'AI Assistant · TaskFlow',
    canActivate: [authGuard] },
  { path: 'plan', loadComponent: () => import('./features/plan/plan-page'), title: 'Plan my week · TaskFlow',
    canActivate: [authGuard] },
  { path: 'agents', loadComponent: () => import('./features/agents/agents-page'), title: 'Agent access · TaskFlow',
    canActivate: [authGuard] },
  { path: 'login', loadComponent: () => import('./features/auth/login-page'), title: 'Log in · TaskFlow',
    canActivate: [guestGuard] },
  { path: '**', loadComponent: () => import('./shared/not-found-page'), title: 'Not found · TaskFlow' },
];
