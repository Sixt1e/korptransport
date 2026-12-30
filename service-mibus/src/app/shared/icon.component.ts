import { Component, computed, input } from '@angular/core';

const PATHS: Record<string, string> = {
  overview: 'M3 3h7v7H3zM14 3h7v4h-7zM14 10h7v11h-7zM3 13h7v8H3z',
  stops: 'M12 21s7-5.5 7-12a7 7 0 1 0-14 0c0 6.5 7 12 7 12z M12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  routes: 'M4 7h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h11 M18 19l3-3-3-3',
  trips: 'M4 7h16v10H4z M8 3v4 M16 3v4 M4 11h16 M7 20v-3 M17 20v-3',
  tracking: 'M12 21s7-5.5 7-12a7 7 0 1 0-14 0c0 6.5 7 12 7 12z M12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M5 21h14',
  reports: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
  admin: 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7l8-4z M9 12l2 2 4-4',
  schemes: 'M4 6h16v14H4z M8 3v4 M16 3v4 M4 10h16 M8 14h3 M8 17h5',
  keys: 'M15 7a4 4 0 1 0 4 4 M15 11l-9 9 M9 17l-2 2 M6 14l2 2',
  settings: 'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4',
  logout: 'M10 17l5-5-5-5 M15 12H3 M21 4v16',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  plus: 'M12 5v14 M5 12h14',
  edit: 'M4 20h4l10-10-4-4L4 16v4z M13 5l4 4',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-5-5',
  'chevron-left': 'M15 18l-6-6 6-6',
  'chevron-down': 'M6 9l6 6 6-6',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  close: 'M6 6l12 12 M18 6L6 18',
  refresh: 'M20 11a8 8 0 1 0-2 6 M20 5v6h-6',
  bus: 'M4 16V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10 M4 16h16 M6 20v-4 M18 20v-4 M7 7h10v5H7z',
  users: 'M16 21v-2a4 4 0 0 0-8 0v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M20 21v-2a4 4 0 0 0-3-3.9 M4 21v-2a4 4 0 0 1 3-3.9',
  arrow: 'M5 12h14 M13 6l6 6-6 6'
};

@Component({
  selector: 'app-icon',
  standalone: true,
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none"
         stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path [attr.d]="path()"></path>
    </svg>
  `,
  styles: [`:host { display: inline-flex; align-items: center; justify-content: center; flex: none; }`]
})
export class IconComponent {
  readonly name = input('overview');
  readonly size = input(18);
  readonly path = computed(() => PATHS[this.name()] ?? PATHS['overview']);
}
