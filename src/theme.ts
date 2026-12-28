import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const KEY = 'azure-atlas.theme';
const systemLight = window.matchMedia('(prefers-color-scheme: light)');
const listeners = new Set<() => void>();

function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
}

/** What the user picked. Until then the page follows the system. */
let picked = savedTheme();
let theme: Theme;

function apply() {
  theme = picked ?? (systemLight.matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#dde5ef' : '#080f1b');
  for (const listener of listeners) listener();
}

systemLight.addEventListener('change', apply);
window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== KEY) return;
  picked = savedTheme();
  apply();
});
apply();

export function setTheme(next: Theme) {
  picked = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Storage is blocked, so the choice lasts as long as the tab.
  }
  apply();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useTheme = () => useSyncExternalStore(subscribe, () => theme);
