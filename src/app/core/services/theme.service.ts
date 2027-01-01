import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'lira-theme';
const LINK_ID = 'prime-theme';

/**
 * ThemeService
 * Tema claro u oscuro. El script de index.html aplica el inicial antes del
 * primer pintado: el guardado o, si no hay, el del sistema operativo.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);

  private readonly _theme = signal<Theme>(
    this.document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark'
  );
  readonly theme = this._theme.asReadonly();

  constructor() {
    // Mientras el usuario no elija, se sigue al sistema
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', e => {
      if (this._stored() === null) this._apply(e.matches ? 'light' : 'dark');
    });
  }

  toggle(): void {
    const next: Theme = this._theme() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Almacenamiento bloqueado: el cambio vale solo para esta visita
    }
    this._apply(next);
  }

  private _stored(): string | null {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private _apply(theme: Theme): void {
    this._theme.set(theme);
    this.document.documentElement.dataset['theme'] = theme;

    // La hoja anterior se quita al cargar la nueva, para no mostrar la página sin estilos
    const previous = this.document.querySelectorAll(`link[id="${LINK_ID}"]`);
    const link = this.document.createElement('link');
    link.id = LINK_ID;
    link.rel = 'stylesheet';
    link.href = `theme-${theme}.css`;
    link.onload = () => previous.forEach(l => l.remove());
    // Tras las anteriores y antes de styles.css, que las ajusta
    const last = previous[previous.length - 1];
    if (last) last.after(link); else this.document.head.prepend(link);
  }
}
