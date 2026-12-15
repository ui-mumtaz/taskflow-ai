import { ErrorDetails, ErrorHandler, Injectable } from '@angular/core';

/**
 * Lesson 2.1: one place for every unhandled error. onViewError (developer preview in 22.2) also says
 * WHICH component failed and which @boundary caught it: the start of real error monitoring.
 */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  handleError(error: unknown): void {
    console.error('[TaskFlow] unhandled error', error);
  }

  onViewError(error: Error, details: ErrorDetails): void {
    const failed = details.declarationType?.name ?? 'unknown';
    const caught = details.boundary ? ` · caught by @boundary in ${details.boundary.type.name}` : '';
    console.warn(`[TaskFlow] ${failed} failed to render${caught}: ${error.message.split('\n')[0]}`);
  }
}
