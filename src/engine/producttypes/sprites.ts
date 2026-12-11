import { z } from 'zod';
import { html, type SafeHtml } from '../rendering/html.ts';
import { page, svgDataUri } from '../rendering/components.ts';
import { SPRITE_KINDS, SPRITE_STYLES, cellOf, colourLimitFor, generateSprite, spriteSvg, type SpriteKind, type SpriteStyle } from '../generation/sprites.ts';
import { blank, blit, decodePng, encodePng, scaleNearest, type Rgba } from '../generation/png.ts';
import { PIXELS_RE, colourCount, decodePixels, isPixelError, shrinkNearest } from '../generation/pixels.ts';
import { POSES, POSE_LABEL } from '../generation/poses.ts';
import { sheetMeta, spriteMeta, unityGuid, unityPackage } from '../packaging/unity.ts';
import { SPRITE_NAMES } from './library.ts';
import { shuffle, type ArtworkItem, type ProductTypeDefinition, type QaFinding, type TypeContext } from './types.ts';
import { coverPage, stdFooter, baseHints } from './common.ts';

/*
 * 2D pixel sprites for game makers (owner, 2026-12-05: "custom product types... 2D and 3D sprites for Unity";
 * decided: 2D sprites first, with a Unity-ready package; 3D means importing and packaging the owner's own models).
 * Owner, 2026-12-06: "8-bit and 16-bit sprites for game designers of retro style graphics", at most 16 per pack,
 * and "I would like to be able to edit or make custom brand new ones", with extra poses of a character.
 *
 * What a buyer gets: every sprite as its own transparent PNG, one sprite sheet, any animation strips, Unity import
 * settings (.meta) beside each PNG, a .unitypackage that drops them into a project, and a PDF contact sheet with the
 * license page like every product.
 *
 * The pixels of a hand-edited or hand-drawn sprite, a redraw's new seed and every pose frame are kept in the content
 * (see generation/pixels.ts for the format), so each change is a new version that is drawn, checked and approved.
 */

const SpriteParams = z.object({
  /** 8-bit: 16 × 16 from one shared retro palette. 16-bit: 32 × 32, rounder and shaded. */
  style: z.enum(SPRITE_STYLES).default('8-bit'),
  /** The most colours one sprite may use before QA warns (3 to 15). Empty: 8 for 8-bit, 15 for 16-bit. */
  colourLimit: z.number().int().min(3).max(15).optional(),
  spriteKind: z.enum([...SPRITE_KINDS, 'mixed']).default('creature'),
  sprites: z.number().int().min(4).max(16).default(16),
  /** PNG size: the pixel art scaled up crisply by this much (Unity's pixels-per-unit follows). */
  pixelScale: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).default(4),
  sheetColumns: z.number().int().min(2).max(16).default(8),
  cover: z.boolean().default(true),
});
type SpriteP = z.infer<typeof SpriteParams>;

const Pixels = z.string().max(5000).regex(PIXELS_RE, 'not in the sprite pixel format');
const SpriteContent = z.object({
  coverSubtitle: z.string().min(3).max(90),
  /** One name per sprite; the pack holds as many sprites as names (1 to 16). */
  names: z.array(z.string().min(3).max(30)).min(1).max(16),
  /** Per sprite: pixels drawn or edited by hand (null: drawn by the app from the seed). */
  art: z.array(z.object({ px: Pixels, from: z.enum(['edited', 'drawn']) }).nullable()).max(16).optional(),
  /** Per sprite: "Redraw this one" picks a new seed; this is how many times (null or 0: the first draw). */
  reroll: z.array(z.number().int().min(0).max(1_000_000).nullable()).max(16).optional(),
  /** Pose strips: frames of one sprite (made by "Add poses", then editable frame by frame). */
  animations: z.array(z.object({ sprite: z.number().int().min(0).max(15), pose: z.enum([...POSES, 'custom']), name: z.string().min(1).max(30), frames: z.array(Pixels).min(1).max(12) })).max(40).optional(),
});
type SpriteC = z.infer<typeof SpriteContent>;

const PER_PAGE = 20;
const ANIMS_PER_PAGE = 7;
const KIND_WORD: Record<SpriteKind, string> = { creature: 'creatures', ship: 'spaceships', potion: 'potions', robot: 'robots', gem: 'gems' };

const kindOf = (p: SpriteP, i: number): SpriteKind => (p.spriteKind === 'mixed' ? SPRITE_KINDS[i % SPRITE_KINDS.length] : p.spriteKind);
/** The seed for sprite i: its place in the pack, moved on by each "Redraw this one". */
export const spriteSeed = (packSeed: number, i: number, reroll = 0) => packSeed + i * 104729 + reroll * 7_368_787;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sprite';
const fileOf = (i: number, name: string) => `sprite-${String(i + 1).padStart(2, '0')}-${slug(name)}.png`;
const animFileOf = (k: number, spriteName: string, name: string) => `anim-${String(k + 1).padStart(2, '0')}-${slug(spriteName)}-${slug(name)}.png`;
const packName = (title: string) => title.replace(/[^A-Za-z0-9 ]+/g, '').trim().replace(/\s+/g, ' ') || 'Sprites';
const isSheet = (a: { name: string }) => a.name === 'sprite-sheet.png';
const isAnim = (a: { name: string }) => a.name.startsWith('anim-');
const isSprite = (a: ArtworkItem) => a.kind === 'png' && !isSheet(a) && !isAnim(a);

function pixelsOrThrow(px: string, cell: number, what: string): Rgba {
  const img = decodePixels(px);
  if (isPixelError(img)) throw new Error(`${what}: ${img.error}`);
  if (img.width !== cell || img.height !== cell) throw new Error(`${what} is ${img.width} × ${img.height}, but this pack's sprites are ${cell} × ${cell}`);
  return img;
}

/** The sprite's pixel art at 1:1 from a stored PNG (stored ones are scaled up by pixelScale). */
function artOf(a: ArtworkItem, scale: number): Rgba | null {
  const img = decodePng(Buffer.from(a.data as Buffer));
  return img ? shrinkNearest(img, scale) : null;
}

export const pixelSprites: ProductTypeDefinition<SpriteP, SpriteC> = {
  id: 'pixel-sprites',
  name: '2D pixel sprites (Unity-ready)',
  family: 'activity',
  category: 'Game Assets',
  description: 'Packs of retro game sprites in 8-bit (16 × 16, shared palette) or 16-bit (32 × 32, shaded) style: creatures, spaceships, potions, robots and gems, or your own drawings, with optional animation poses. Transparent PNGs, a sprite sheet and a Unity package with pixel-perfect import settings.',
  paramsSchema: SpriteParams,
  contentSchema: SpriteContent,
  defaultParams: () => SpriteParams.parse({}),
  defaultTitle: (ctx) => `${ctx.params.style} Pixel ${ctx.params.spriteKind === 'mixed' ? 'Game' : KIND_WORD[ctx.params.spriteKind].replace(/^./, (c) => c.toUpperCase())} Sprite Pack`,
  aiContent: false,
  artwork: 'procedural',
  colourArtwork: true,
  variationAxes: ['spriteKind', 'style', 'seed'],
  deterministicContent: (ctx, rand) => {
    const p = ctx.params;
    const used = new Set<string>();
    const names = Array.from({ length: p.sprites }, (_, i) => {
      const lists = SPRITE_NAMES[kindOf(p, i)];
      const adj = shuffle(rand, lists.adjectives), noun = shuffle(rand, lists.nouns);
      for (const a of adj) for (const n of noun) { const nm = `${a} ${n}`; if (!used.has(nm)) { used.add(nm); return nm; } }
      return `${adj[0]} ${noun[0]} ${i + 1}`;
    });
    return { coverSubtitle: `${p.sprites} ${p.style} pixel ${p.spriteKind === 'mixed' ? 'game sprites' : KIND_WORD[p.spriteKind]} for your games`, names };
  },
  async generateArtwork(ctx, content) {
    const p = ctx.params;
    const art = cellOf(p.style);
    const cell = art * p.pixelScale;
    const n = content.names.length;
    const rows = Math.ceil(n / p.sheetColumns);
    const sheet = blank(p.sheetColumns * cell, rows * cell);
    const out: ArtworkItem[] = [];
    for (let i = 0; i < n; i++) {
      const own = content.art?.[i];
      const name = content.names[i];
      let image: Rgba;
      let provenance: Record<string, unknown>;
      if (own) {
        image = pixelsOrThrow(own.px, art, `Sprite ${i + 1} (${name})`);
        provenance = own.from === 'drawn'
          ? { generator: 'hand-drawn@1', style: p.style, colours: colourCount(image), scale: p.pixelScale }
          : { generator: 'procedural-sprite@1', edited: true, kind: kindOf(p, i), seed: spriteSeed(ctx.seed, i, content.reroll?.[i] ?? 0), style: p.style, colours: colourCount(image), scale: p.pixelScale };
      } else {
        const g = generateSprite(kindOf(p, i), spriteSeed(ctx.seed, i, content.reroll?.[i] ?? 0), p.style);
        image = g.image;
        provenance = { generator: 'procedural-sprite@1', ...g.stats, scale: p.pixelScale };
      }
      const big = scaleNearest(image, p.pixelScale);
      blit(sheet, big, (i % p.sheetColumns) * cell, Math.floor(i / p.sheetColumns) * cell);
      out.push({ name: fileOf(i, name), kind: 'png', data: encodePng(big), widthPx: cell, heightPx: cell, role: 'deliverable', provenance });
    }
    out.push({ name: 'sprite-sheet.png', kind: 'png', data: encodePng(sheet), widthPx: sheet.width, heightPx: sheet.height, role: 'deliverable', provenance: { generator: 'procedural-sprite-sheet@1', columns: p.sheetColumns, rows, cell, count: n, seed: ctx.seed, style: p.style } });
    (content.animations ?? []).forEach((a, k) => {
      if (a.sprite >= n) throw new Error(`Animation "${a.name}" belongs to sprite ${a.sprite + 1}, but the pack has ${n}`);
      const frames = a.frames.map((f, j) => pixelsOrThrow(f, art, `Frame ${j + 1} of "${a.name}"`));
      const strip = blank(frames.length * cell, cell);
      frames.forEach((f, j) => blit(strip, scaleNearest(f, p.pixelScale), j * cell, 0));
      const base = content.art?.[a.sprite];
      out.push({ name: animFileOf(k, content.names[a.sprite], a.name), kind: 'png', data: encodePng(strip), widthPx: strip.width, heightPx: cell, role: 'deliverable', provenance: { generator: base?.from === 'drawn' ? 'hand-drawn@1' : 'sprite-poses@1', sprite: a.sprite, pose: a.pose, frames: frames.length, style: p.style, scale: p.pixelScale } });
    });
    return out;
  },
  render(ctx, content, art) {
    const p = ctx.params;
    const ppu = cellOf(p.style) * p.pixelScale;
    const sprites = art.filter(isSprite);
    const anims = art.filter((a) => a.kind === 'png' && isAnim(a));
    const svgOf = (img: Rgba | null) => (img ? svgDataUri(spriteSvg(img)) : '');
    const spriteImg = (a: ArtworkItem) => svgOf(artOf(a, p.pixelScale));
    const tile = (a: ArtworkItem, i: number) => html`<div class="sprite-tile"><div class="sprite-box"><img src="${spriteImg(a)}" alt="${content.names[i] ?? ''}"></div><div class="small"><b>${content.names[i] ?? ''}</b></div><div class="tiny">${a.name}</div></div>`;
    const style = html`<style>.sprite-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:3mm 4mm;align-content:start;flex:1;min-height:0}.sprite-tile{text-align:center}.sprite-box,.anim-frame{border:0.3mm solid var(--line);border-radius:2mm;display:flex;align-items:center;justify-content:center;background-color:#fff;background-image:linear-gradient(45deg,#eee 25%,transparent 25%),linear-gradient(-45deg,#eee 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eee 75%),linear-gradient(-45deg,transparent 75%,#eee 75%);background-size:4mm 4mm;background-position:0 0,0 2mm,2mm -2mm,-2mm 0}.sprite-box{aspect-ratio:1}.sprite-box img{width:70%;image-rendering:pixelated}.tiny{font-size:6.5pt;color:var(--muted);word-break:break-all}.cover-sprites{display:grid;grid-template-columns:repeat(3,22mm);gap:3mm}.cover-sprites img{width:22mm;image-rendering:pixelated}.anim-row{display:flex;align-items:center;gap:3mm;margin-bottom:3mm}.anim-label{width:38mm;flex:none}.anim-frame{width:17mm;height:17mm;flex:none}.anim-frame img{width:80%;image-rendering:pixelated}</style>`;
    const pages: SafeHtml[] = [];
    if (p.cover) pages.push(coverPage(ctx, ctx.title, content.coverSubtitle, html`${style}<div class="cover-sprites">${sprites.slice(0, 9).map((a) => html`<img src="${spriteImg(a)}" alt="">`)}</div>`));
    for (let start = 0; start < sprites.length; start += PER_PAGE) {
      pages.push(page(html`${style}<div class="h2" style="flex:none">${start === 0 ? 'The sprites' : 'The sprites (continued)'}</div><div class="small" style="flex:none;margin-bottom:3mm">${p.style} style. Each is its own transparent PNG (${ppu} × ${ppu} px), and all are on sprite-sheet.png. The checkerboard shows where the background is see-through.</div><div class="sprite-grid">${sprites.slice(start, start + PER_PAGE).map((a, k) => tile(a, start + k))}</div>${stdFooter(ctx, `Sprites ${start + 1}–${Math.min(sprites.length, start + PER_PAGE)}`)}`));
    }
    const animList = content.animations ?? [];
    for (let start = 0; start < animList.length; start += ANIMS_PER_PAGE) {
      const rows = animList.slice(start, start + ANIMS_PER_PAGE).map((a, k) => {
        const file = anims[start + k];
        const frames = a.frames.map((f) => { const img = decodePixels(f); return isPixelError(img) ? null : img; });
        return html`<div class="anim-row"><div class="anim-label"><div class="small"><b>${content.names[a.sprite] ?? ''}</b>: ${a.pose === 'custom' ? a.name : POSE_LABEL[a.pose]}</div><div class="tiny">${file?.name ?? ''}</div></div>${frames.map((f) => html`<div class="anim-frame"><img src="${svgOf(f)}" alt=""></div>`)}</div>`;
      });
      pages.push(page(html`${style}<div class="h2" style="flex:none">${start === 0 ? 'Animations' : 'Animations (continued)'}</div><div class="small" style="flex:none;margin-bottom:3mm">Each strip is one PNG with its frames side by side, left to right, already sliced for Unity.</div><div style="flex:1">${rows}</div>${stdFooter(ctx, 'Animations')}`));
    }
    pages.push(page(html`<div class="h2" style="flex:none">Using these sprites</div>
      <div class="box" style="flex:none"><div class="label">In Unity</div><ol class="small" style="margin:1mm 0 0 4mm;padding:0;line-height:1.6">
        <li>Open your project, then choose Assets → Import Package → Custom Package and pick the .unitypackage file. Press Import.</li>
        <li>The sprites arrive in Assets/${packName(ctx.title)}, already set up as pixel-art sprites: Point filtering (no blur), no compression, ${ppu} pixels per unit.</li>
        <li>Drag a sprite into your scene, or open sprite-sheet.png in the Sprite Editor: it is already sliced, one named sprite per cell.</li>
        ${animList.length ? html`<li>Animations: expand a strip in the Animations folder, select its frames and drag them into the scene. Unity makes the animation clip for you.</li>` : ''}
        <li>No package? Copy the PNG files together with their .meta files into your Assets folder; the settings come with them.</li>
      </ol></div>
      <div class="box" style="flex:none;margin-top:4mm"><div class="label">Other engines and art tools</div><div class="small" style="line-height:1.6">Every PNG has a transparent background. The sheet is ${p.sheetColumns} sprites wide, each cell ${ppu} × ${ppu} px, read left to right, top to bottom${animList.length ? '; animation strips are one row of frames of the same size' : ''}. Turn off smoothing (use "nearest" or "point" filtering) so the pixels stay sharp.</div></div>
      <div style="flex:1"></div>${stdFooter(ctx, 'How to use')}`));
    // Unity: a .meta beside every PNG, and the same files in a .unitypackage.
    const folder = `Assets/${packName(ctx.title)}`;
    const key = (n: string) => `${slug(ctx.title)}:${ctx.seed}:${n}`;
    const sheetArt = art.find(isSheet);
    const cells = sprites.map((_a, i) => ({ name: slug(content.names[i] ?? `sprite-${i + 1}`), x: (i % p.sheetColumns) * ppu, y: Math.floor(i / p.sheetColumns) * ppu, width: ppu, height: ppu }));
    const metas = sprites.map((a) => ({ a, guid: unityGuid(key(a.name)), meta: spriteMeta(unityGuid(key(a.name)), ppu), path: `${folder}/Sprites/${a.name}` }));
    const animMetas = anims.map((a, k) => {
      const an = animList[k];
      const frameCells = (an?.frames ?? []).map((_f, j) => ({ name: `${slug(content.names[an.sprite] ?? 'sprite')}_${slug(an.name)}_${j}`, x: j * ppu, y: 0, width: ppu, height: ppu }));
      const guid = unityGuid(key(a.name));
      return { a, guid, meta: sheetMeta(guid, ppu, ppu, frameCells), path: `${folder}/Animations/${a.name}` };
    });
    const sheetGuid = unityGuid(key('sprite-sheet.png'));
    const sheetMetaText = sheetArt ? sheetMeta(sheetGuid, ppu, Number(sheetArt.heightPx ?? 0), cells) : '';
    const pkg = unityPackage([
      ...[...metas, ...animMetas].map((m) => ({ path: m.path, guid: m.guid, data: Buffer.from(m.a.data as Buffer), meta: m.meta })),
      ...(sheetArt ? [{ path: `${folder}/sprite-sheet.png`, guid: sheetGuid, data: Buffer.from(sheetArt.data as Buffer), meta: sheetMetaText }] : []),
    ]);
    return {
      pages,
      extraFiles: [
        ...[...metas, ...animMetas].map((m) => ({ fileName: `${m.a.name}.meta`, kind: 'unity_meta', mime: 'text/plain', data: m.meta, role: 'deliverable' as const })),
        ...(sheetArt ? [{ fileName: 'sprite-sheet.png.meta', kind: 'unity_meta', mime: 'text/plain', data: sheetMetaText, role: 'deliverable' as const }] : []),
        { fileName: `${slug(ctx.title)}.unitypackage`, kind: 'unity_package', mime: 'application/gzip', data: pkg, role: 'deliverable' as const },
      ],
    };
  },
  expectedPageCount: (ctx, c) => (ctx.params.cover ? 1 : 0) + Math.ceil(c.names.length / PER_PAGE) + Math.ceil((c.animations?.length ?? 0) / ANIMS_PER_PAGE) + 1,
  consistencyChecks: (ctx, c, art) => spriteChecks(ctx, c, art),
  qaText: (c) => [c.coverSubtitle, ...c.names, ...(c.animations ?? []).filter((a) => a.pose === 'custom').map((a) => a.name)],
  listingHints: (ctx) => {
    const p = ctx.params;
    const px = cellOf(p.style) * p.pixelScale;
    return baseHints(ctx, ['pixel art sprites', `${p.style} sprites`, 'retro game art', 'unity sprite pack', '2d game assets', 'sprite sheet', 'indie game art', `pixel ${p.spriteKind === 'mixed' ? 'characters' : KIND_WORD[p.spriteKind]}`],
      [`${p.sprites} original ${p.style} pixel sprites`, p.style === '8-bit' ? `Up to ${colourLimitFor(p.style, p.colourLimit)} colors per sprite from one shared retro palette` : `Shaded 32 × 32 art with up to ${colourLimitFor(p.style, p.colourLimit)} colors per sprite`, `Transparent PNGs, ${px} × ${px} px each`, 'A sprite sheet, already sliced for Unity', 'Unity package with pixel-perfect import settings'],
      [`${p.sprites} PNG sprites with Unity .meta files`, '1 sprite sheet (PNG + .meta)', '1 .unitypackage', '1 PDF contact sheet'],
      'In Unity: Assets → Import Package → Custom Package, and pick the .unitypackage. Or copy the PNG and .meta files into your Assets folder. In other engines, use the PNGs or the sheet and turn smoothing off.');
  },
};

/** The sprite pack's own QA: the right number of sprites at the right size, see-through backgrounds, the sheet on its grid, the style's colour limit, and whole animation strips. */
export function spriteChecks(ctx: TypeContext<SpriteP>, c: SpriteC, art: ArtworkItem[]): QaFinding[] {
  const p = ctx.params;
  const base = cellOf(p.style as SpriteStyle);
  const cell = base * p.pixelScale;
  const n = c.names.length;
  const sprites = art.filter(isSprite);
  const anims = art.filter((a) => a.kind === 'png' && isAnim(a));
  const sheet = art.find(isSheet);
  const limit = colourLimitFor(p.style as SpriteStyle, p.colourLimit);
  const bad: string[] = [];
  const tooColourful: string[] = [];
  sprites.forEach((a, i) => {
    const img = decodePng(Buffer.from(a.data as Buffer));
    if (!img) { bad.push(`${a.name}: not a readable RGBA PNG`); return; }
    if (img.width !== cell || img.height !== cell) bad.push(`${a.name}: ${img.width} × ${img.height}, expected ${cell} × ${cell}`);
    // Drawn by hand, a sprite may fill its square on purpose (a floor tile); the app's own always leave the corners clear.
    if (c.art?.[i]?.from !== 'drawn') {
      const corners = [[0, 0], [img.width - 1, 0], [0, img.height - 1], [img.width - 1, img.height - 1]].map(([x, y]) => img.data[(y * img.width + x) * 4 + 3]);
      if (corners.some((alpha) => alpha !== 0)) bad.push(`${a.name}: background is not transparent`);
    }
    let opaque = 0;
    for (let k = 3; k < img.data.length; k += 4) if (img.data[k] === 255) opaque++;
    if (opaque < 8 * (base / 16) ** 2 * p.pixelScale ** 2) bad.push(`${a.name}: almost empty`);
    const colours = colourCount(img);
    if (colours > limit) tooColourful.push(`${a.name}: ${colours} colours`);
  });
  const animBad: string[] = [];
  (c.animations ?? []).forEach((an, k) => {
    const file = anims[k];
    if (!file) { animBad.push(`"${an.name}": no strip was made`); return; }
    const img = decodePng(Buffer.from(file.data as Buffer));
    if (!img || img.width !== an.frames.length * cell || img.height !== cell) animBad.push(`${file.name}: expected ${an.frames.length} frames of ${cell} px`);
    an.frames.forEach((f, j) => {
      const fr = decodePixels(f);
      if (isPixelError(fr)) { animBad.push(`"${an.name}" frame ${j + 1}: ${fr.error}`); return; }
      if (colourCount(fr) > limit) tooColourful.push(`"${an.name}" frame ${j + 1}: ${colourCount(fr)} colours`);
      if (colourCount(fr) === 0) animBad.push(`"${an.name}" frame ${j + 1} is empty`);
    });
  });
  const rows = Math.ceil(n / p.sheetColumns);
  const sheetImg = sheet ? decodePng(Buffer.from(sheet.data as Buffer)) : null;
  const sheetOk = !!sheetImg && sheetImg.width === p.sheetColumns * cell && sheetImg.height === rows * cell;
  return [
    { code: 'artwork_count', severity: 'hard', passed: sprites.length === n, message: `${sprites.length} sprites for ${n} names` },
    { code: 'sprite_png', severity: 'hard', passed: bad.length === 0, message: bad.length ? bad.slice(0, 8).join('; ') : `Every sprite is a ${cell} × ${cell} PNG with a transparent background`, details: bad },
    { code: 'sprite_sheet', severity: 'hard', passed: sheetOk, message: sheetOk ? `Sprite sheet ${p.sheetColumns} × ${rows} cells of ${cell} px` : sheet ? `Sprite sheet is ${sheetImg?.width ?? '?'} × ${sheetImg?.height ?? '?'}, expected ${p.sheetColumns * cell} × ${rows * cell}` : 'No sprite sheet' },
    { code: 'sprite_colours', severity: 'warning', passed: tooColourful.length === 0, message: tooColourful.length ? `More than ${limit} colours, the ${p.style} limit: ${tooColourful.slice(0, 6).join('; ')}` : `Every sprite keeps to the ${p.style} limit of ${limit} colours`, details: tooColourful },
    ...(c.animations?.length ? [{ code: 'sprite_animation', severity: 'hard' as const, passed: animBad.length === 0, message: animBad.length ? animBad.slice(0, 6).join('; ') : `${c.animations.length} animation strip(s), every frame in place`, details: animBad }] : []),
  ];
}
