import { TestBed } from '@angular/core/testing';
import { ThemeService } from './theme.service';

describe('ThemeService (Lesson 19.7)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('starts light when nothing is saved (jsdom has no matchMedia)', () => {
    expect(TestBed.inject(ThemeService).theme()).toBe('light');
  });

  it('puts .dark on <html> and saves the choice', () => {
    const theme = TestBed.inject(ThemeService);
    theme.toggle();
    TestBed.tick(); // the effect writes to the DOM
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('taskflow.theme')).toBe('dark');
  });

  it('starts with the saved choice', () => {
    localStorage.setItem('taskflow.theme', 'dark');
    expect(TestBed.inject(ThemeService).theme()).toBe('dark');
  });
});
