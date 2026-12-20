// "One per line" list boxes in Settings (spelling allowlist, blocked terms, platforms, ...).
// The box keeps exactly what you typed, so Enter and spaces stay put while you type.
// Only the saved list is cleaned up: one entry per line, spaces trimmed off the ends, blank lines dropped.

export function parseListText(text: string): string[] {
  return text.split('\n').map((x) => x.trim()).filter(Boolean);
}

// The box text to show when the saved list changes from outside (load, Save, Reset to defaults).
// Keeps what you are typing when it already means the same list, so a half-typed line is not wiped.
export function listTextFor(current: string, list: string[]): string {
  return parseListText(current).join('\n') === list.join('\n') ? current : list.join('\n');
}
