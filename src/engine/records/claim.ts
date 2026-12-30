import type { ImageRecord } from './types.ts';

export interface ClaimSummary { claim: string[]; disclose: string[]; missing: string[]; text: string }

/**
 * What to claim as your own work and what to disclose as machine-made, worked out from the record. This is the part to
 * hand to someone else: it leaves out the prompts, settings, seeds and notes, which stay private.
 */
export function claimSummary(r: ImageRecord): ClaimSummary {
  const fixes = (n: number) => r.log.filter((l) => l.what === 'correction' && l.step === n).map((l) => ` (corrected: ${l.note})`).join('');
  const claim = r.human_steps.map((h, i) => `${h.who} ${h.action}: ${h.what_changed}${fixes(i + 1)}`);
  const disclose = [...new Set(r.machine_steps.map((s) => {
    const own = /^(procedural|sprite)-/.test(s.model);
    return own ? `Drawn by the app's own drawing engine (${s.model}), not by a person and not by an AI model` : `Generated with an AI model: ${s.model}`;
  }))];
  for (const l of r.log.filter((x) => x.what === 'imported')) disclose.push(`Imported picture "${l.original_name ?? ''}"${l.source_tool ? `, made with ${l.source_tool} (as typed at import)` : '; what made it was not written down'}`);
  const missing: string[] = [];
  if (!r.human_steps.length) missing.push('There is no step by a person in this record yet, so it shows nothing to claim.');
  if (r.log.some((l) => (l.what === 'drawn_on_screen' || l.what === 'edited_on_screen') && !r.human_steps.some((h) => h.after_file === l.file))) missing.push('It was drawn or changed in the pixel editor, but nobody has said what they did.');
  const part = (title: string, rows: string[]) => (rows.length ? [title, ...rows.map((x) => `- ${x}`), ''] : []);
  const text = [`${r.id}${r.theme ? ` (${r.theme})` : ''}`, '', ...part('Made by a person (what to claim):', claim), ...part('Made by a machine or from outside (what to disclose):', disclose), ...part('Still missing:', missing)].join('\n').trim();
  return { claim, disclose, missing, text };
}
