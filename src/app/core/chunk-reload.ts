import { NavigationError } from '@angular/router';

/** After a new deploy, an open tab still asks for the OLD lazy files, which are gone. Load the page once more, from the server. */
const STALE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/;

export function reloadOnStaleChunk(e: NavigationError): void {
  if (!STALE.test(String(e.error))) return;
  if (sessionStorage.getItem('taskflow.reloaded') === e.url) return; // reloaded once already: don't loop
  sessionStorage.setItem('taskflow.reloaded', e.url);
  location.assign(e.url);
}
