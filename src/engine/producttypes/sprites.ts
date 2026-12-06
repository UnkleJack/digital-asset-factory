import { z } from 'zod';
import { html, type SafeHtml } from '../rendering/html.ts';
import { page, svgDataUri } from '../rendering/components.ts';
import { SPRITE_CELL, SPRITE_KINDS, generateSprite, spriteSvg, type SpriteKind } from '../generation/sprites.ts';
import { blank, blit, decodePng, encodePng, scaleNearest } from '../generation/png.ts';
import { sheetMeta, spriteMeta, unityGuid, unityPackage } from '../packaging/unity.ts';
import { SPRITE_NAMES } from './library.ts';
import { shuffle, type ArtworkItem, type ProductTypeDefinition, type QaFinding, type TypeContext } from './types.ts';
import { coverPage, stdFooter, baseHints } from './common.ts';

/*
 * 2D pixel sprites for game makers (owner, 2026-12-05: "custom product types... 2D and 3D sprites for Unity";
 * decided: 2D sprites first, with a Unity-ready package; 3D means importing and packaging the owner's own models).
 *
 * What a buyer gets: every sprite as its own transparent PNG, one sprite sheet, Unity import settings (.meta) beside each
 * PNG, a .unitypackage that drops them into a project, and a PDF contact sheet with the license page like every product.
 * Made entirely on this computer from the seed: no AI, same seed same sprites.
 */

const SpriteParams = z.object({
  spriteKind: z.enum([...SPRITE_KINDS, 'mixed']).default('creature'),
  sprites: z.number().int().min(4).max(16).default(16),
  /** PNG size: the 16 px art scaled up crisply by this much (Unity's pixels-per-unit follows). */
  pixelScale: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).default(4),
  sheetColumns: z.number().int().min(2).max(16).default(8),
  cover: z.boolean().default(true),
});
type SpriteP = z.infer<typeof SpriteParams>;
const SpriteContent = z.object({ coverSubtitle: z.string().min(3).max(90), names: z.array(z.string().min(3).max(30)).min(4).max(16) });
type SpriteC = z.infer<typeof SpriteContent>;

const PER_PAGE = 20;
const KIND_WORD: Record<SpriteKind, string> = { creature: 'creatures', ship: 'spaceships', potion: 'potions', robot: 'robots', gem: 'gems' };

const kindOf = (p: SpriteP, i: number): SpriteKind => (p.spriteKind === 'mixed' ? SPRITE_KINDS[i % SPRITE_KINDS.length] : p.spriteKind);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fileOf = (i: number, name: string) => `sprite-${String(i + 1).padStart(2, '0')}-${slug(name)}.png`;
const packName = (title: string) => title.replace(/[^A-Za-z0-9 ]+/g, '').trim().replace(/\s+/g, ' ') || 'Sprites';
const isSheet = (a: { name: string }) => a.name === 'sprite-sheet.png';

interface SpriteProv { generator: string; kind?: SpriteKind; seed?: number; scale?: number; columns?: number; rows?: number }

export const pixelSprites: ProductTypeDefinition<SpriteP, SpriteC> = {
  id: 'pixel-sprites',
  name: '2D pixel sprites (Unity-ready)',
  family: 'activity',
  category: 'Game Assets',
  description: 'Packs of original 16-pixel game sprites (creatures, spaceships, potions, robots, gems) as transparent PNGs, a sprite sheet and a Unity package with pixel-perfect import settings.',
  paramsSchema: SpriteParams,
  contentSchema: SpriteContent,
  defaultParams: () => SpriteParams.parse({}),
  defaultTitle: (ctx) => `Pixel ${ctx.params.spriteKind === 'mixed' ? 'Game' : KIND_WORD[ctx.params.spriteKind].replace(/^./, (c) => c.toUpperCase())} Sprite Pack`,
  aiContent: false,
  artwork: 'procedural',
  colourArtwork: true,
  variationAxes: ['spriteKind', 'seed'],
  deterministicContent: (ctx, rand) => {
    const p = ctx.params;
    const used = new Set<string>();
    const names = Array.from({ length: p.sprites }, (_, i) => {
      const lists = SPRITE_NAMES[kindOf(p, i)];
      const adj = shuffle(rand, lists.adjectives), noun = shuffle(rand, lists.nouns);
      for (const a of adj) for (const n of noun) { const nm = `${a} ${n}`; if (!used.has(nm)) { used.add(nm); return nm; } }
      return `${adj[0]} ${noun[0]} ${i + 1}`;
    });
    return { coverSubtitle: `${p.sprites} pixel ${p.spriteKind === 'mixed' ? 'game sprites' : KIND_WORD[p.spriteKind]} for your games`, names };
  },
  async generateArtwork(ctx, content) {
    const p = ctx.params;
    const cell = SPRITE_CELL * p.pixelScale;
    const rows = Math.ceil(p.sprites / p.sheetColumns);
    const sheet = blank(p.sheetColumns * cell, rows * cell);
    const out: ArtworkItem[] = [];
    for (let i = 0; i < p.sprites; i++) {
      const { image, stats } = generateSprite(kindOf(p, i), ctx.seed + i * 104729);
      const big = scaleNearest(image, p.pixelScale);
      blit(sheet, big, (i % p.sheetColumns) * cell, Math.floor(i / p.sheetColumns) * cell);
      out.push({ name: fileOf(i, content.names[i] ?? `sprite ${i + 1}`), kind: 'png', data: encodePng(big), widthPx: cell, heightPx: cell, role: 'deliverable', provenance: { generator: 'procedural-sprite@1', ...stats, scale: p.pixelScale } });
    }
    out.push({ name: 'sprite-sheet.png', kind: 'png', data: encodePng(sheet), widthPx: sheet.width, heightPx: sheet.height, role: 'deliverable', provenance: { generator: 'procedural-sprite-sheet@1', columns: p.sheetColumns, rows, cell, count: p.sprites, seed: ctx.seed } });
    return out;
  },
  render(ctx, content, art) {
    const p = ctx.params;
    const sprites = art.filter((a) => !isSheet(a));
    const svgOf = (a: ArtworkItem) => { const pr = a.provenance as unknown as SpriteProv; return svgDataUri(spriteSvg(generateSprite(pr.kind ?? 'creature', pr.seed ?? 0).image)); };
    const tile = (a: ArtworkItem, i: number) => html`<div class="sprite-tile"><div class="sprite-box"><img src="${svgOf(a)}" alt="${content.names[i] ?? ''}"></div><div class="small"><b>${content.names[i] ?? ''}</b></div><div class="tiny">${a.name}</div></div>`;
    const style = html`<style>.sprite-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:3mm 4mm;align-content:start;flex:1;min-height:0}.sprite-tile{text-align:center}.sprite-box{aspect-ratio:1;border:0.3mm solid var(--line);border-radius:2mm;display:flex;align-items:center;justify-content:center;background-color:#fff;background-image:linear-gradient(45deg,#eee 25%,transparent 25%),linear-gradient(-45deg,#eee 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eee 75%),linear-gradient(-45deg,transparent 75%,#eee 75%);background-size:4mm 4mm;background-position:0 0,0 2mm,2mm -2mm,-2mm 0}.sprite-box img{width:70%;image-rendering:pixelated}.tiny{font-size:6.5pt;color:var(--muted);word-break:break-all}.cover-sprites{display:grid;grid-template-columns:repeat(3,22mm);gap:3mm}.cover-sprites img{width:22mm;image-rendering:pixelated}</style>`;
    const pages: SafeHtml[] = [];
    if (p.cover) pages.push(coverPage(ctx, ctx.title, content.coverSubtitle, html`${style}<div class="cover-sprites">${sprites.slice(0, 9).map((a) => html`<img src="${svgOf(a)}" alt="">`)}</div>`));
    for (let start = 0; start < sprites.length; start += PER_PAGE) {
      pages.push(page(html`${style}<div class="h2" style="flex:none">${start === 0 ? 'The sprites' : 'The sprites (continued)'}</div><div class="small" style="flex:none;margin-bottom:3mm">Each is its own transparent PNG (${SPRITE_CELL * p.pixelScale} × ${SPRITE_CELL * p.pixelScale} px), and all are on sprite-sheet.png. The checkerboard shows where the background is see-through.</div><div class="sprite-grid">${sprites.slice(start, start + PER_PAGE).map((a, k) => tile(a, start + k))}</div>${stdFooter(ctx, `Sprites ${start + 1}–${Math.min(sprites.length, start + PER_PAGE)}`)}`));
    }
    const ppu = SPRITE_CELL * p.pixelScale;
    pages.push(page(html`<div class="h2" style="flex:none">Using these sprites</div>
      <div class="box" style="flex:none"><div class="label">In Unity</div><ol class="small" style="margin:1mm 0 0 4mm;padding:0;line-height:1.6">
        <li>Open your project, then choose Assets → Import Package → Custom Package and pick the .unitypackage file. Press Import.</li>
        <li>The sprites arrive in Assets/${packName(ctx.title)}, already set up as pixel-art sprites: Point filtering (no blur), no compression, ${ppu} pixels per unit.</li>
        <li>Drag a sprite into your scene, or open sprite-sheet.png in the Sprite Editor: it is already sliced, one named sprite per cell.</li>
        <li>No package? Copy the PNG files together with their .meta files into your Assets folder; the settings come with them.</li>
      </ol></div>
      <div class="box" style="flex:none;margin-top:4mm"><div class="label">Other engines and art tools</div><div class="small" style="line-height:1.6">Every PNG has a transparent background. The sheet is ${p.sheetColumns} sprites wide, each cell ${ppu} × ${ppu} px, read left to right, top to bottom. Turn off smoothing (use "nearest" or "point" filtering) so the pixels stay sharp.</div></div>
      <div style="flex:1"></div>${stdFooter(ctx, 'How to use')}`));
    // Unity: a .meta beside every PNG, and the same files in a .unitypackage.
    const folder = `Assets/${packName(ctx.title)}`;
    const key = (n: string) => `${slug(ctx.title)}:${ctx.seed}:${n}`;
    const sheetArt = art.find(isSheet);
    const cells = sprites.map((a, i) => ({ name: slug(content.names[i] ?? `sprite-${i + 1}`), x: (i % p.sheetColumns) * ppu, y: Math.floor(i / p.sheetColumns) * ppu, width: ppu, height: ppu }));
    const metas = sprites.map((a) => ({ a, guid: unityGuid(key(a.name)), meta: spriteMeta(unityGuid(key(a.name)), ppu), path: `${folder}/Sprites/${a.name}` }));
    const sheetGuid = unityGuid(key('sprite-sheet.png'));
    const sheetMetaText = sheetArt ? sheetMeta(sheetGuid, ppu, Number(sheetArt.heightPx ?? 0), cells) : '';
    const pkg = unityPackage([
      ...metas.map((m) => ({ path: m.path, guid: m.guid, data: Buffer.from(m.a.data as Buffer), meta: m.meta })),
      ...(sheetArt ? [{ path: `${folder}/sprite-sheet.png`, guid: sheetGuid, data: Buffer.from(sheetArt.data as Buffer), meta: sheetMetaText }] : []),
    ]);
    return {
      pages,
      extraFiles: [
        ...metas.map((m) => ({ fileName: `${m.a.name}.meta`, kind: 'unity_meta', mime: 'text/plain', data: m.meta, role: 'deliverable' as const })),
        ...(sheetArt ? [{ fileName: 'sprite-sheet.png.meta', kind: 'unity_meta', mime: 'text/plain', data: sheetMetaText, role: 'deliverable' as const }] : []),
        { fileName: `${slug(ctx.title)}.unitypackage`, kind: 'unity_package', mime: 'application/gzip', data: pkg, role: 'deliverable' as const },
      ],
    };
  },
  expectedPageCount: (ctx) => (ctx.params.cover ? 1 : 0) + Math.ceil(ctx.params.sprites / PER_PAGE) + 1,
  consistencyChecks: (ctx, c, art) => spriteChecks(ctx, c, art),
  qaText: (c) => [c.coverSubtitle, ...c.names],
  listingHints: (ctx) => {
    const p = ctx.params;
    const px = SPRITE_CELL * p.pixelScale;
    return baseHints(ctx, ['pixel art sprites', 'game sprites', 'unity sprite pack', '2d game assets', 'sprite sheet', 'indie game art', `pixel ${p.spriteKind === 'mixed' ? 'characters' : KIND_WORD[p.spriteKind]}`],
      [`${p.sprites} original pixel sprites`, `Transparent PNGs, ${px} × ${px} px each`, 'A sprite sheet, already sliced for Unity', 'Unity package with pixel-perfect import settings'],
      [`${p.sprites} PNG sprites with Unity .meta files`, '1 sprite sheet (PNG + .meta)', '1 .unitypackage', '1 PDF contact sheet'],
      'In Unity: Assets → Import Package → Custom Package, and pick the .unitypackage. Or copy the PNG and .meta files into your Assets folder. In other engines, use the PNGs or the sheet and turn smoothing off.');
  },
};

/** The sprite pack's own QA: the right number of sprites, transparent and the right size, and a sheet on its grid. */
export function spriteChecks(ctx: TypeContext<SpriteP>, c: SpriteC, art: ArtworkItem[]): QaFinding[] {
  const p = ctx.params;
  const cell = SPRITE_CELL * p.pixelScale;
  const sprites = art.filter((a) => a.kind === 'png' && !isSheet(a));
  const sheet = art.find(isSheet);
  const bad: string[] = [];
  for (const a of sprites) {
    const img = decodePng(Buffer.from(a.data as Buffer));
    if (!img) { bad.push(`${a.name}: not a readable RGBA PNG`); continue; }
    if (img.width !== cell || img.height !== cell) bad.push(`${a.name}: ${img.width} × ${img.height}, expected ${cell} × ${cell}`);
    const corners = [[0, 0], [img.width - 1, 0], [0, img.height - 1], [img.width - 1, img.height - 1]].map(([x, y]) => img.data[(y * img.width + x) * 4 + 3]);
    if (corners.some((alpha) => alpha !== 0)) bad.push(`${a.name}: background is not transparent`);
    let opaque = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] === 255) opaque++;
    if (opaque < 20 * p.pixelScale * p.pixelScale) bad.push(`${a.name}: almost empty`);
  }
  const rows = Math.ceil(p.sprites / p.sheetColumns);
  const sheetImg = sheet ? decodePng(Buffer.from(sheet.data as Buffer)) : null;
  const sheetOk = !!sheetImg && sheetImg.width === p.sheetColumns * cell && sheetImg.height === rows * cell;
  return [
    { code: 'artwork_count', severity: 'hard', passed: sprites.length === p.sprites, message: `${sprites.length} sprites for ${p.sprites}` },
    { code: 'content_count', severity: 'hard', passed: c.names.length >= p.sprites, message: `${c.names.length} names` },
    { code: 'sprite_png', severity: 'hard', passed: bad.length === 0, message: bad.length ? bad.slice(0, 8).join('; ') : `Every sprite is a ${cell} × ${cell} PNG with a transparent background`, details: bad },
    { code: 'sprite_sheet', severity: 'hard', passed: sheetOk, message: sheetOk ? `Sprite sheet ${p.sheetColumns} × ${rows} cells of ${cell} px` : sheet ? `Sprite sheet is ${sheetImg?.width ?? '?'} × ${sheetImg?.height ?? '?'}, expected ${p.sheetColumns * cell} × ${rows * cell}` : 'No sprite sheet' },
  ];
}
