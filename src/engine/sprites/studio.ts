// The sprite studio's server side (owner, 2026-12-06: "Redraw this one", a pixel editor, "Add poses", and "make custom
// brand new ones"). Everything here either reads a pack or previews a change; saving is an ordinary content edit
// (POST /api/versions/:id/edit), so each change is a new version that is drawn, checked and approved like any other.
import type { AppContext } from '../../app/context.ts';
import { notFound, validation } from '../../core/errors.ts';
import { updateVersion } from '../../db/repos.ts';
import { audit } from '../../logging/logger.ts';
import { loadArtwork, startPipeline } from '../../jobs/pipeline.ts';
import { createProduct, versionContext } from '../specification/service.ts';
import { createBatch, addToBatch } from '../approval/batches.ts';
import { productType } from '../producttypes/registry.ts';
import { spriteSeed } from '../producttypes/sprites.ts';
import { RETRO_PALETTE, RETRO_RAMPS, SPRITE_KINDS, cellOf, colourLimitFor, generateSprite, type SpriteKind, type SpriteStyle } from '../generation/sprites.ts';
import { decodePng } from '../generation/png.ts';
import { decodePixels, encodePixels, isPixelError, shrinkNearest } from '../generation/pixels.ts';
import { POSES, POSE_LABEL, makePose, type Pose } from '../generation/poses.ts';

interface SpriteParamsLike { style: SpriteStyle; colourLimit?: number; spriteKind: SpriteKind | 'mixed'; pixelScale: number; sheetColumns: number }
interface SpriteContentLike { coverSubtitle: string; names: string[]; art?: ({ px: string; from: 'edited' | 'drawn' } | null)[]; reroll?: (number | null)[]; animations?: { sprite: number; pose: Pose | 'custom'; name: string; frames: string[] }[] }

function spriteVersion(app: AppContext, versionId: string) {
  const { version, product, ctx } = versionContext(app, versionId);
  if (product.product_type !== 'pixel-sprites') throw validation('This product is not a sprite pack.');
  if (!version.content) throw validation('This version has no content yet. Wait for it to be made.');
  return { version, product, params: ctx.params as SpriteParamsLike, seed: ctx.seed, content: version.content as SpriteContentLike };
}

const kindOf = (p: SpriteParamsLike, i: number): SpriteKind => (p.spriteKind === 'mixed' ? SPRITE_KINDS[i % SPRITE_KINDS.length] : p.spriteKind);

/** A pack as the studio shows it: each sprite's pixels (read back from its drawn PNG), where it came from, and its poses. */
export function readSpritePack(app: AppContext, versionId: string) {
  const { version, params, content } = spriteVersion(app, versionId);
  const art = loadArtwork(app, versionId).filter((a) => a.kind === 'png' && /^sprite-\d\d-/.test(a.name));
  const sprites = content.names.map((name, i) => {
    const own = content.art?.[i];
    let px = own?.px ?? null;
    if (!px && art[i]) {
      const img = decodePng(Buffer.from(art[i].data as Buffer));
      if (img) px = encodePixels(shrinkNearest(img, params.pixelScale));
    }
    if (!px) px = encodePixels(generateSprite(kindOf(params, i), spriteSeed(0, i), params.style).image); // not drawn yet: a stand-in
    return { index: i, name, px, from: own?.from ?? 'app', kind: kindOf(params, i), reroll: content.reroll?.[i] ?? 0 };
  });
  return {
    versionId: version.id,
    status: version.status,
    style: params.style,
    cell: cellOf(params.style),
    colourLimit: colourLimitFor(params.style, params.colourLimit),
    palette: params.style === '8-bit' ? RETRO_PALETTE : null,
    ramps: params.style === '8-bit' ? RETRO_RAMPS : null,
    sprites,
    animations: content.animations ?? [],
    poses: POSES.map((p) => ({ id: p, label: POSE_LABEL[p] })),
    content,
  };
}

/** "Redraw this one": the next seed's sprite for that place in the pack, to look at before saving. */
export function previewRedraw(app: AppContext, versionId: string, index: number, reroll: number): { px: string; reroll: number } {
  const { params, seed, content } = spriteVersion(app, versionId);
  if (index < 0 || index >= content.names.length) throw notFound('Sprite', String(index + 1));
  return { px: encodePixels(generateSprite(kindOf(params, index), spriteSeed(seed, index, reroll), params.style).image), reroll };
}

/** "Add poses": frames of the given sprite for each pose asked for. Nothing is saved. */
export function previewPoses(px: string, poses: readonly Pose[] = POSES): { pose: Pose; name: string; frames: string[] }[] {
  const img = decodePixels(px);
  if (isPixelError(img)) throw validation(`The sprite can't be read: ${img.error}`);
  return poses.map((pose) => ({ pose, name: pose, frames: makePose(img, pose).map(encodePixels) })).filter((p) => p.frames.length);
}

/**
 * A new pack from the owner's own drawings: made with these sprites as its content, so the factory draws the files
 * from them (no generation), and they count as Human-made.
 */
export function createDrawnPack(app: AppContext, input: { title?: string; style: SpriteStyle; pixelScale?: 1 | 2 | 4 | 8; sprites: { name: string; px: string }[]; marketplaces?: string[] }) {
  const cell = cellOf(input.style);
  if (!input.sprites.length) throw validation('Draw at least one sprite first.');
  if (input.sprites.length > 16) throw validation('A pack holds at most 16 sprites.');
  input.sprites.forEach((s, i) => {
    const img = decodePixels(s.px);
    if (isPixelError(img)) throw validation(`Sprite ${i + 1}: ${img.error}`);
    if (img.width !== cell || img.height !== cell) throw validation(`Sprite ${i + 1} is ${img.width} × ${img.height}; ${input.style} sprites are ${cell} × ${cell}.`);
  });
  const def = productType('pixel-sprites');
  const n = input.sprites.length;
  const { product, version } = createProduct(app, {
    productType: 'pixel-sprites',
    title: input.title?.trim() || `${input.style} Pixel Sprite Pack`,
    params: { style: input.style, sprites: Math.max(4, n), ...(input.pixelScale && { pixelScale: input.pixelScale }), sheetColumns: Math.min(8, Math.max(2, n)) },
  } as never);
  const content = def.contentSchema.parse({
    coverSubtitle: `${n} hand-drawn ${input.style} pixel sprite${n === 1 ? '' : 's'} for your games`,
    names: input.sprites.map((s) => s.name.trim()),
    art: input.sprites.map((s) => ({ px: s.px, from: 'drawn' })),
  });
  updateVersion(app.db, version.id, { content, content_provenance: { generator: 'hand-drawn@1', sprites: n, style: input.style } });
  const batchId = createBatch(app, `Manual — ${product.title}`.slice(0, 120), 'manual');
  addToBatch(app, batchId, version.id);
  startPipeline(app, version.id, { marketplaces: input.marketplaces });
  audit(app.db, 'user', 'sprites.drawn_pack', 'product', product.id, { sprites: n, style: input.style });
  return { productId: product.id, versionId: version.id, batchId };
}
