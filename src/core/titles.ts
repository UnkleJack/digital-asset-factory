// A variation that would share its source's title gets a label such as "(design, paper variation)" so the two can
// be told apart in the back office. That label is for the owner only: buyers never see it.

/** What a variation can change, as written in the label. */
export const VARIATION_AXES = ['design', 'audience', 'theme', 'paper', 'parameters', 'license', 'seed', 'words', 'AI note'] as const;
export type VariationAxis = (typeof VARIATION_AXES)[number];

const TITLE_MAX = 120;
const AXIS = `(?:${VARIATION_AXES.join('|')})`;
const LABEL = new RegExp(`(?:\\s*\\(${AXIS}(?:, ${AXIS})* variation\\))+\\s*$`);

/** The title a buyer sees (pages, download, listing, marketing kit): the product's title without the variation label. */
export function buyerTitle(title: string): string {
  return title.replace(LABEL, '').trim() || title;
}

/** The back-office title of a variation. A long title is shortened, never the label, so the label can always be taken off. */
export function variationTitle(sourceTitle: string, changed: readonly VariationAxis[]): string {
  const label = ` (${changed.join(', ')} variation)`;
  return `${buyerTitle(sourceTitle).slice(0, TITLE_MAX - label.length).trimEnd()}${label}`;
}
