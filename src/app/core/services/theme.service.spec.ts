import { TestBed } from '@angular/core/testing';
import { ThemeService } from './theme.service';

describe('ThemeService', () => {
  const root = document.documentElement;

  beforeEach(() => localStorage.removeItem('lira-theme'));
  afterEach(() => {
    localStorage.removeItem('lira-theme');
    delete root.dataset['theme'];
    document.querySelectorAll('link[id="prime-theme"]').forEach(l => l.remove());
  });

  it('parte del tema que dejó index.html', () => {
    root.dataset['theme'] = 'light';
    expect(TestBed.inject(ThemeService).theme()).toBe('light');
  });

  it('alterna, aplica y recuerda el tema', () => {
    root.dataset['theme'] = 'dark';
    const service = TestBed.inject(ThemeService);
    service.toggle();
    expect(service.theme()).toBe('light');
    expect(root.dataset['theme']).toBe('light');
    expect(localStorage.getItem('lira-theme')).toBe('light');
    expect(document.querySelector<HTMLLinkElement>('#prime-theme')?.href).toContain('theme-light.css');
    service.toggle();
    expect(service.theme()).toBe('dark');
    expect(localStorage.getItem('lira-theme')).toBe('dark');
  });
});
