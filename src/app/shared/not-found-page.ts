import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  template: `<h1 class="text-2xl font-bold">Page not found</h1><a routerLink="/tasks" class="mt-4 inline-block text-indigo-600 underline">Back to your tasks</a>`,
})
export default class NotFoundPage {}
