/**
 * Who made it (owner, 2026-12-05): AI-made, App-made, Human-made, and Reference for items on the Imports shelf.
 * Worked out on the server from the provenance every version and file already carries (src/engine/provenance/origin.ts).
 * Each badge has its own symbol and words, so it never relies on colour.
 */
export type MadeBy = 'ai' | 'app' | 'human' | 'reference';

export const MADE_BY: Record<MadeBy, { label: string; icon: string; hint: string }> = {
  ai: { label: 'AI-made', icon: '✦', hint: 'An AI wrote the text on its pages or drew its artwork' },
  app: { label: 'App-made', icon: '⚙', hint: "Made by the app itself: the built-in content library or the app's own drawing code, no AI" },
  human: { label: 'Human-made', icon: '✋', hint: 'Built from your own pictures, brought in through Imports' },
  reference: { label: 'Reference', icon: '📎', hint: 'Brought in through Imports to guide or feed products; not a product itself' },
};

export function MadeByBadge({ value }: { value?: string | null }) {
  const m = MADE_BY[(value as MadeBy) ?? 'app'] ?? MADE_BY.app;
  return <span className={`made-by mb-${value ?? 'app'}`} title={m.hint}><span aria-hidden="true">{m.icon}</span> {m.label}</span>;
}
