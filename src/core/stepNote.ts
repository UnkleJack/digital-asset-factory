const VAGUE = /^(i )?(just )?(cleaned( it)?( up)?|clean ?up|fixed|fixes|edited|edits?|changed|changes|tweaked|tweaks|touch(ed)?[ -]?ups?|touched( it)? up|improved|updated|adjusted|finished|polished|made (it )?better|retouched|small changes|minor changes)( it| this| things| stuff| some things| the (picture|image|drawing|art))?( up)?( a (bit|little))?$/i;

/** A tip when a note about a person's work says nothing a stranger could check, or null when it's fine. */
export function vagueNote(text: string): string | null {
  const t = text.trim().replace(/[.!]+$/, '');
  if (!t) return null;
  if (VAGUE.test(t) || t.split(/\s+/).length < 3) return 'Say which part and what you did to it, like "redrew the left wing and added scales". A note like this one proves very little later.';
  return null;
}
