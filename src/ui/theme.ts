export type ThemeChoice = 'system' | 'light' | 'dark';

const THEME_KEY = 'chess.theme';

function isChoice(v: unknown): v is ThemeChoice {
  return v === 'system' || v === 'light' || v === 'dark';
}

export function getTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (isChoice(v)) return v;
  } catch { /* storage unavailable */ }
  return 'system';
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  try { localStorage.setItem(THEME_KEY, choice); } catch { /* ignore */ }
}

export function initTheme(): void {
  applyTheme(getTheme());
  const select = document.getElementById('theme') as HTMLSelectElement | null;
  if (!select) return;
  select.value = getTheme();
  select.addEventListener('change', () => {
    if (isChoice(select.value)) applyTheme(select.value);
  });
}
