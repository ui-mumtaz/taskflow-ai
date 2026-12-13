import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import TaskDetailPage from './task-detail-page';

/** Ask before leaving the edit page with changes that were not saved. Logged out? Nothing to ask: the save can't work. */
export const unsavedChangesGuard: CanDeactivateFn<TaskDetailPage> = (page) =>
  !inject(AuthService).isLoggedIn() || !page.editForm().dirty() || confirm('You have unsaved changes. Leave anyway?');
