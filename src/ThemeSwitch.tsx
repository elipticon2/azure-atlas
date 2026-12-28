import { MoonIcon, SunIcon } from '@phosphor-icons/react';
import { setTheme, useTheme } from './theme';

export function ThemeSwitch() {
  const theme = useTheme();
  return (
    <div className="segments" role="group" aria-label="Colour mode">
      <button type="button" aria-pressed={theme === 'light'} aria-label="Light mode" title="Light mode" onClick={() => setTheme('light')}>
        <SunIcon size={18} />
      </button>
      <button type="button" aria-pressed={theme === 'dark'} aria-label="Dark mode" title="Dark mode" onClick={() => setTheme('dark')}>
        <MoonIcon size={18} />
      </button>
    </div>
  );
}
