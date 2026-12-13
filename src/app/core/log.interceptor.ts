import { HttpInterceptorFn } from '@angular/common/http';
import { environment } from '../../environments/environment';

/** Development only: print every request in the console. */
export const logInterceptor: HttpInterceptorFn = (req, next) => {
  if (environment.logRequests) console.log('→', req.method, req.url);
  return next(req);
};
