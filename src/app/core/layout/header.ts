import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { ThemeService } from '../theme/theme.service';
import { BOARD_TITLE } from '../../features/board/board-title';

@Component({
  selector: 'app-header',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './header.html',
  styleUrl: './header.scss',
})
export class Header {
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  protected readonly links = [
    { path: '/tasks', label: 'Tasks' },
    { path: '/board', label: BOARD_TITLE },
    { path: '/assistant', label: 'AI Assistant' },
    { path: '/plan', label: 'Plan my week' },
    { path: '/agents', label: 'Agents' },
  ];

  protected logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
