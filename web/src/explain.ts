/**
 * Plain-English help (owner, 2026-12-05: "fees and profit clarity", "QA and rendering clarity").
 * Every line here describes what the code really does (src/engine/qa/service.ts, src/config/settings.ts,
 * src/engine/listing/profit.ts). Nothing is promised that the app doesn't do (Constitution 5.2).
 */

export interface CheckHelp {
  name: string;
  /** "blocks": a failure stops approval. "warns": a yellow flag you can say is fine in Review. */
  effect: 'blocks' | 'warns' | 'blocks or warns';
  what: string;
  fix: string;
}

/** Every automatic QA check, by its code. Listing checks carry ":marketplace" after the code. */
export const QA_CHECKS: Record<string, CheckHelp> = {
  files_exist: { name: 'Files are all there', effect: 'blocks', what: 'Every file the product made is still on disk and unchanged since it was made.', fix: 'Re-run packaging (Repackage) or remake the product.' },
  pdf_valid: { name: 'The PDF opens', effect: 'blocks', what: 'The PDF opens, has the expected number of pages, and every page is the paper size and orientation you chose.', fix: 'Remake it. If it keeps failing, check Settings → Making → Rendering.' },
  pdf_links: { name: 'Clickable links work', effect: 'blocks', what: 'For dated products with month tabs: the PDF has the expected number of clickable links, and each one lands on a page.', fix: 'Remake the product.' },
  render_diagnostics: { name: 'Drawing report exists', effect: 'blocks', what: 'Chrome left its report about drawing the pages. Without it the layout checks below cannot run.', fix: 'Remake it. Check that Chrome is found (there is a banner on To do when it isn\'t, Settings → Making → Rendering).' },
  layout_overflow: { name: 'No cut-off text', effect: 'blocks', what: 'No text or box is clipped or spills out of its space on the page.', fix: 'Shorten the text (edit the product), choose fewer items per page, or a larger paper size.' },
  layout_margins: { name: 'Inside the print margins', effect: 'blocks', what: 'Nothing goes past the safe print margin (with the small tolerance set in Settings → Quality & rules → QA).', fix: 'Pick another design system with wider margins, or a larger paper size.' },
  fonts: { name: 'Fonts embedded', effect: 'blocks', what: 'Every font the pages use loaded and is embedded in the PDF, so it prints the same everywhere.', fix: 'Pick fonts from the built-in list in Templates.' },
  render_errors: { name: 'No outside requests', effect: 'blocks', what: 'The page did not try to load anything from the internet and reported no errors while drawing.', fix: 'Remake it. If it repeats, it is a bug: copy the technical detail from its card on Fix.' },
  content_consistency: { name: 'Content adds up', effect: 'blocks', what: "The product type's own checks: for example, every word in a word search is placed in its grid, and every maze can be solved.", fix: 'Remake the product.' },
  content_present: { name: 'Content was made', effect: 'blocks', what: 'The product has its words and items.', fix: 'Remake it. Check the AI settings if it was meant to use AI.' },
  placeholder_content: { name: 'No placeholder text', effect: 'blocks', what: 'No leftover filler such as "Lorem ipsum", "TODO" or "[insert …]".', fix: 'Edit the product text, or remake it.' },
  policy_terms: { name: 'No blocked words', effect: 'blocks', what: 'None of your blocked words (trademarks, licensed characters, brands) appear in the product.', fix: 'Edit or remake it. The list is in Settings → Quality & rules → Compliance.' },
  spelling: { name: 'Spelling', effect: 'warns', what: "Words not in this computer's dictionary or the app's list of modern words.", fix: 'Fix real typos. For correct words, accept the warning or add them to the allowlist (Settings → Quality & rules → QA).' },
  duplicate_exact: { name: 'Not an exact copy', effect: 'blocks', what: 'No other product has exactly the same content and settings.', fix: 'Change the settings or remake it for different content.' },
  near_duplicate: { name: 'Not too similar', effect: 'blocks or warns', what: 'How much of the text overlaps your most similar product. A warning from the warn level; it blocks only when it is near-identical and also has the same design, paper and settings.', fix: 'Change the topic or settings, or accept the warning if the overlap is intended (a variation).' },
  file_formats: { name: 'Files are valid', effect: 'blocks', what: 'Every file opens and is valid for its format (PNG, SVG, PDF, text).', fix: 'Remake or repackage it.' },
  provenance: { name: 'Origin recorded', effect: 'blocks', what: 'The record of what made the text and every piece of artwork is saved (this drives the AI-made label and the Etsy AI disclosure).', fix: 'Remake the product.' },
  artwork_unique: { name: 'No page repeats', effect: 'blocks or warns', what: 'No two artwork files in the product are the same picture. It blocks when the Factory drew them (a pattern book with a repeated page) and only warns for imported or hand-drawn files, in case you meant it.', fix: 'Remake it to draw new pages, or replace the repeated imported file.' },
  image_quality: { name: 'AI pictures print well', effect: 'warns', what: 'For AI-drawn coloring pictures: clean black-and-white line art (not too much grey, no colour), and enough resolution when it fills the page.', fix: 'Remake the product for new pictures, or accept the warning after looking at it.' },
  bundle_complete: { name: 'Every bundle item is ready', effect: 'blocks', what: 'For packs: every product in it passed QA and has its files.', fix: 'Fix or remove the item that is not ready.' },
  license_present: { name: 'License included', effect: 'blocks', what: 'The license file is in the package.', fix: 'Repackage.' },
  license_current: { name: 'License is up to date', effect: 'blocks', what: 'The license in LICENSE.txt, the ZIP and the PDF matches the current text in Settings → Selling → License text.', fix: 'Press Repackage on the product, or Repackage all in Settings → Selling → License text.' },
  license_draft: { name: 'License wording reviewed', effect: 'warns', what: 'The classroom and commercial license texts start as drafts. This warns while the product ships one unchanged.', fix: 'Read and edit the text in Settings → Selling → License text.' },
  package_zip: { name: 'Customer ZIP is complete', effect: 'blocks', what: 'The ZIP a buyer downloads opens and holds every file it should.', fix: 'Repackage.' },
  listings_present: { name: 'Listings were written', effect: 'blocks', what: 'At least one marketplace listing draft was prepared.', fix: 'Run the listing step again (Jobs log → Retry) or remake the product.' },
  listing_rules: { name: 'Listing meets the marketplace rules', effect: 'blocks', what: "Title, description, tags, images and price fit that marketplace's limits.", fix: 'Edit the listing in Listings & posting; the row says which field is wrong.' },
  listing_policy: { name: 'Listing has no blocked words', effect: 'blocks', what: 'The listing text has none of your blocked words.', fix: 'Edit the listing.' },
  listing_placeholder: { name: 'Listing has no placeholder text', effect: 'blocks', what: 'No leftover filler in the listing.', fix: 'Edit the listing.' },
  listing_spelling: { name: 'Listing spelling', effect: 'warns', what: 'Unknown words in the listing text.', fix: 'Fix typos in Listings & posting, or accept the warning.' },
};

export function checkHelp(code: string): CheckHelp | undefined {
  return QA_CHECKS[code] ?? QA_CHECKS[code.split(':')[0]];
}

/** One line under a settings field, by its path (part.key or part.group.key). */
export const FIELD_HINTS: Record<string, string> = {
  'generation.nvidia.thinking': 'NVIDIA\'s Nemotron models think before they answer, and you wait while they do. "On" is NVIDIA\'s normal. "Low" and "Off" should be faster, but may write worse. Try Compare thinking (AI providers and keys, on this tab) before you change it. Other models ignore this.',
  'generation.quickChecks.checkProvider': 'Which AI does the quick checks: the reason check on your review notes and "Help me with this" on QA warnings. "Same as the main text AI" uses your normal first choice and backups. Pick another one to try it first; a paid one (Anthropic) is used here even with paid backups off.',
  'generation.quickChecks.checkModel': 'The model for the AI picked above, for example claude-haiku-5-5 for Anthropic (fast and very cheap). Leave empty to use that provider\'s own model setting.',
  'generation.quickChecks.timeoutSeconds': 'The longest you wait on one quick check, in seconds (10 to 300), across every AI it tries. Past it, a review note waits in the queue and is checked again in a minute.',
  'generation.cloudflare.accountId': 'Your Cloudflare account ID: 32 letters and digits, shown on the right of the Workers AI page in the Cloudflare dashboard. The API token goes in AI providers and keys.',
  'generation.cloudflare.steps': 'How many drawing steps per picture, 1 to 8 (4 is Cloudflare\'s default). More steps can look cleaner but use more of the free 10,000 Neurons a day. Each picture is 1024 × 1024: 4 steps cost 172.8 Neurons (about 57 pictures a day), 2 steps cost 96 (about 104 a day), 8 steps about 326 (about 30 a day). Measured on Cloudflare on 2026-12-13.',
  'generation.cloudflare.atDailyCap': 'When the day\'s free Neurons run out. "Wait" pauses picture jobs until 00:00 UTC, so no backup (like Pollinations, which stamps its name on pictures) fills in. A Cloudflare outage still moves on to the backups either way.',
  'generation.comfyui.baseUrl': 'The address ComfyUI shows when it starts. The version you start from Terminal uses http://127.0.0.1:8188.',
  'generation.comfyui.timeoutMinutes': 'The longest DAF waits for one picture before it stops it, in minutes (1 to 120). Pictures are drawn on this computer, so a slower one needs longer. An M5 Mac with 16 GB takes about 2.',
  'rendering.chromePath': 'Where Chrome (or Edge) is on this computer. Leave empty and the app finds it. Chrome draws every PDF and preview.',
  'rendering.concurrency': 'How many pages Chrome draws at the same time (1 to 6). Higher is faster but uses more memory.',
  'rendering.previewDpi': 'Sharpness of the preview pictures you see in the app (48 to 200). Does not change the PDF you sell.',
  'rendering.previewPages': 'How many pages get a preview picture (1 to 20).',
  'rendering.pageTimeoutMs': 'How long Chrome may take to draw one document before it gives up, in milliseconds (90000 = 90 seconds).',
  'qa.nearDuplicateWarn': 'Text overlap with your most similar product that raises a warning (0.8 = 80%).',
  'qa.nearDuplicateFail': 'Overlap that blocks approval (0.97 = 97%), but only when the design, paper and settings are also the same.',
  'qa.spellingEnabled': 'Check spelling on product pages and listings. Unknown words are warnings, never blocks.',
  'qa.spellingAllowlist': 'Words the spelling check should accept, one per line (names, brand-safe made-up words).',
  'qa.minImageDpi': 'Lowest print resolution allowed for an AI picture that fills the page (200 is good for home printing).',
  'qa.lineArtMaxMidtoneRatio': 'Most grey allowed in an AI coloring picture before it warns (0.15 = 15% of the picture).',
  'qa.marginToleranceMm': 'How far (in millimetres) something may poke past the safe print margin before it fails.',
  'packing.autoFeed': 'Send each product to Packs as soon as you approve it. Nothing unapproved is ever packed.',
  'packing.maxOpenCarts': 'How many packs can be in progress at once (1 to 12).',
  'packing.targetSize': 'How many products make a full pack (2 to 20).',
  'packing.minSize': 'The fewest products a pack may have when it is finished early (by you, or because it sat too long).',
  'packing.joinThreshold': 'How closely a product\'s tags must match a pack\'s tags to join it (0 to 1; 0.6 = 60%).',
  'packing.relaxedThreshold': 'The looser match used when the app sorts the waiting products again (0.35 = 35%).',
  'packing.maxCartsPerProduct': 'How many packs in progress one product may be in at the same time.',
  'packing.maxPacksPerProduct': 'How many finished packs one product may end up in.',
  'packing.maxSameTypePerCart': 'Most products of the same product type in one pack, so a pack stays varied.',
  'packing.cooldownDays': 'Days a product waits before going into another pack with mostly the same tags.',
  'packing.staleHours': 'A pack in progress older than this is finished (if big enough) or emptied when the app sorts the waiting ones.',
  'packing.autoBuild': 'Finish a full pack straight away. It still goes through the checks and your Review.',
  'packing.autoUnjam': 'When all packs in progress are taken and approved products still wait, make room by itself: finish the fullest pack that has enough products, or empty the smallest one if the waiting products would make a bigger pack.',
  'packing.marketplaces': 'Which marketplaces a finished pack gets listings for, one per line (etsy, gumroad, generic).',
  'marketplaces.fees.etsy.listingFeeCents': 'Paid once per listing (and again when it renews), in cents. 20 = $0.20.',
  'marketplaces.fees.etsy.transactionPercent': "Etsy's share of each sale price, in percent.",
  'marketplaces.fees.etsy.processingPercent': 'Payment processing, the percent part (US Etsy Payments).',
  'marketplaces.fees.etsy.processingFixedCents': 'Payment processing, the fixed part per sale, in cents.',
  'marketplaces.fees.gumroad.directPercent': "Gumroad's share when the buyer came through your own link, in percent.",
  'marketplaces.fees.gumroad.directFixedCents': 'Plus this fixed amount per sale through your own link, in cents.',
  'marketplaces.fees.gumroad.discoverPercent': "Gumroad's share when the buyer found you through Gumroad Discover, in percent.",
  'marketplaces.fees.generic.known': 'Tick once you have typed in your own web shop\'s fees, so the "what you keep" line is shown for it.',
  'marketplaces.fees.generic.percent': "Your web shop's (or payment provider's) share of each sale, in percent.",
  'marketplaces.fees.generic.fixedCents': 'Plus this fixed amount per sale, in cents.',
};
