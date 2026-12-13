import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Task } from './task.model';
import { AuthService } from '../../core/auth/auth.service';
import { TokenStore } from '../../core/auth/token-store';

/** What the fake server answers to GET /api/tasks in the tests. */
export const SEED: Task[] = [
  { id: 't1', title: 'Plan the store', notes: '', done: true, createdAt: 1 },
  { id: 't2', title: 'Write the tests', notes: '', done: false, createdAt: 2 },
];

/** HttpClient with a fake backend: no request leaves the test. */
export const provideTaskApiTesting = () => [provideHttpClient(), provideHttpClientTesting()];

export const httpTesting = () => TestBed.inject(HttpTestingController);

/** A JWT-shaped token that expires in an hour (only its payload is read in the app). */
export const testToken = (exp = Math.floor(Date.now() / 1000) + 3600) => `x.${btoa(JSON.stringify({ exp }))}.x`;

/** Logged in without a server: a token that works, and a user. The task list only loads for a user. */
export function logIn(user = { id: 'u1', name: 'Ana' }): void {
  TestBed.inject(TokenStore).token.set(testToken());
  TestBed.inject(AuthService).signInAs(user);
}

/**
 * Let the answer arrive: one macrotask (async code like a form action can finish),
 * then wait until Angular has rendered.
 */
export async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await TestBed.inject(ApplicationRef).whenStable();
}

/** Answers the store's first GET /api/tasks and waits until the list is there. */
export async function answerTaskList(tasks: Task[] = SEED): Promise<void> {
  TestBed.tick(); // the resource sends its request from an effect: run it first
  httpTesting().expectOne('/api/tasks').flush(tasks);
  await settle();
}
