import { useEffect } from 'react';
import { api, setDefaultPageSize } from './api.ts';

/**
 * Themes and text size (owner, 2026-12-05). Saved in Settings (`appearance`), so every computer that opens this
 * app sees the same choice. The last choice is also kept in this browser, only so the page doesn't flash the
 * default colours while the settings load.
 */
export interface Appearance {
  officeTheme: 'system' | 'dark' | 'light' | 'contrast' | 'paper';
  officeText: 'normal' | 'large' | 'xlarge';
  arcadeTheme: 'classic' | 'clean' | 'contrast' | 'synthwave';
  arcadeText: 'normal' | 'large' | 'xlarge';
}

export const DEFAULT_APPEARANCE: Appearance = { officeTheme: 'system', officeText: 'normal', arcadeTheme: 'classic', arcadeText: 'normal' };

export const OFFICE_THEMES: { id: Appearance['officeTheme']; label: string; hint: string }[] = [
  { id: 'system', label: 'Match my computer', hint: 'Dark or light, following the computer' },
  { id: 'dark', label: 'Dark', hint: 'Dark gray with soft lime, and white pages dimmed' },
  { id: 'light', label: 'Light', hint: 'Light gray with green' },
  { id: 'contrast', label: 'High contrast', hint: 'Black and white, yellow highlights' },
  { id: 'paper', label: 'Warm paper', hint: 'Cream and brown, easy for long reading' },
];
export const ARCADE_THEMES: { id: Appearance['arcadeTheme']; label: string; hint: string }[] = [
  { id: 'classic', label: 'Classic neon', hint: 'The original cabinet, pixel font' },
  { id: 'clean', label: 'Clean', hint: 'Same cabinet, every label in an easy-to-read font' },
  { id: 'contrast', label: 'High contrast', hint: 'Black, white and yellow, easy-to-read font' },
  { id: 'synthwave', label: 'Synthwave', hint: 'Purple night with pink and cyan neon' },
];
export const TEXT_SIZES: { id: Appearance['officeText']; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'large', label: 'Large' },
  { id: 'xlarge', label: 'Extra large' },
];
const OFFICE_SCALE: Record<Appearance['officeText'], number> = { normal: 1.1, large: 1.25, xlarge: 1.45 };
export const ARCADE_SCALE: Record<Appearance['arcadeText'], number> = { normal: 1.15, large: 1.35, xlarge: 1.6 };

const STORE = 'daf.appearance';
const EVENT = 'daf-appearance';

function remembered(): Appearance {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? { ...DEFAULT_APPEARANCE, ...(JSON.parse(raw) as Partial<Appearance>) } : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/** Applies the back-office theme and text size to the whole page. */
function applyOffice(a: Appearance): void {
  const root = document.documentElement;
  if (a.officeTheme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', a.officeTheme);
  root.style.setProperty('--text-scale', String(OFFICE_SCALE[a.officeText] ?? 1.1));
}

let current: Appearance = remembered();
applyOffice(current);

export function currentAppearance(): Appearance {
  return current;
}

/** Use the new choice now, everywhere on this page, and remember it for the next load. */
export function setAppearance(a: Appearance): void {
  current = a;
  applyOffice(a);
  try {
    localStorage.setItem(STORE, JSON.stringify(a));
  } catch {
    // storage blocked: the saved setting still applies on the next load
  }
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** Saves the choice in Settings and applies it. */
export async function saveAppearance(patch: Partial<Appearance>): Promise<Appearance> {
  const next = { ...current, ...patch };
  setAppearance(next);
  const saved = await api<Appearance>('/settings/appearance', { method: 'PATCH', body: patch });
  setAppearance({ ...DEFAULT_APPEARANCE, ...saved });
  return current;
}

/** Loads the saved choice once when the app starts. */
export function useLoadAppearance(): void {
  useEffect(() => {
    api<{ settings: { appearance?: Appearance; behavior?: { pageSize?: number } } }>('/settings')
      .then((d) => {
        if (d.settings.appearance) setAppearance({ ...DEFAULT_APPEARANCE, ...d.settings.appearance });
        if (d.settings.behavior?.pageSize) setDefaultPageSize(d.settings.behavior.pageSize);
      })
      .catch(() => undefined);
  }, []);
}

/** Re-renders a component when the appearance changes (the arcade uses it for its own theme). */
export function onAppearanceChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}
