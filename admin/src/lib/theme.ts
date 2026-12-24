// Light or dark: as the device has it, or as the person chose for this browser. The tokens of the dark look hang on data-theme.
const KEY = 'kz.theme';
export type Theme = 'auto' | 'light' | 'dark';
const device = window.matchMedia?.('(prefers-color-scheme: dark)');

export function theme(): Theme {
  try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark') return v; } catch { /* storage disabled */ }
  return 'auto';
}
export function applyTheme(): void {
  const t = theme();
  document.documentElement.dataset.theme = t === 'auto' ? (device?.matches ? 'dark' : 'light') : t;
}
export function saveTheme(t: Theme): void {
  try { if (t === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); } catch { /* storage disabled */ }
  applyTheme();
}
device?.addEventListener?.('change', applyTheme);
