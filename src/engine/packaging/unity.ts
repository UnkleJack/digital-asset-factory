// Unity-ready files for 2D sprites (owner, 2026-12-05: "2D sprites for Unity", "a Unity-ready package").
// - A .meta file next to each PNG holds Unity's import settings, so the sprites arrive pixel-perfect: Sprite type,
//   Point filtering (no blur), no compression, alpha as transparency, and the pixels-per-unit of the art. The sheet's
//   .meta also slices it into named sprites.
// - A .unitypackage (Assets → Import Package → Custom Package) holds the same files under Assets/<pack name>/.
//   The format is a gzipped tar: one folder per asset, named by its GUID, holding `asset`, `asset.meta` and `pathname`.
// GUIDs come from the product and file name, so repackaging gives the same GUIDs and Unity updates in place.
// Not checked inside Unity itself from this computer; the settings Unity doesn't find here it fills with its defaults.
import { gzipSync } from 'node:zlib';
import { sha256 } from '../../core/hash.ts';

export const unityGuid = (key: string) => sha256(`unity:${key}`).slice(0, 32);
const internalId = (key: string) => String(BigInt(`0x${sha256(`id:${key}`).slice(0, 15)}`));

export interface SheetSlice { name: string; x: number; y: number; width: number; height: number }

function textureMeta(guid: string, ppu: number, mode: 1 | 2, slices: SheetSlice[] = []): string {
  const sprites = slices.map((s) => [
    '    - serializedVersion: 2',
    `      name: ${s.name}`,
    '      rect:',
    '        serializedVersion: 2',
    `        x: ${s.x}`,
    `        y: ${s.y}`,
    `        width: ${s.width}`,
    `        height: ${s.height}`,
    '      alignment: 0',
    '      pivot: {x: 0.5, y: 0.5}',
    '      border: {x: 0, y: 0, z: 0, w: 0}',
    `      spriteID: ${unityGuid(`${guid}:${s.name}`)}`,
    `      internalID: ${internalId(`${guid}:${s.name}`)}`,
  ].join('\n'));
  return [
    'fileFormatVersion: 2',
    `guid: ${guid}`,
    'TextureImporter:',
    '  serializedVersion: 12',
    '  mipmaps:',
    '    enableMipMap: 0',
    '  isReadable: 0',
    '  textureSettings:',
    '    serializedVersion: 2',
    '    filterMode: 0',
    '    aniso: 1',
    '    mipBias: 0',
    '    wrapU: 1',
    '    wrapV: 1',
    '    wrapW: 1',
    '  nPOTScale: 0',
    '  spriteMode: ' + mode,
    '  spriteExtrude: 1',
    '  spriteMeshType: 0',
    '  alignment: 0',
    '  spritePivot: {x: 0.5, y: 0.5}',
    `  spritePixelsToUnits: ${ppu}`,
    '  alphaUsage: 1',
    '  alphaIsTransparency: 1',
    '  textureType: 8',
    '  textureShape: 1',
    '  platformSettings:',
    '  - serializedVersion: 3',
    '    buildTarget: DefaultTexturePlatform',
    '    maxTextureSize: 2048',
    '    textureCompression: 0',
    '  spriteSheet:',
    '    serializedVersion: 2',
    slices.length ? `    sprites:\n${sprites.join('\n')}` : '    sprites: []',
    slices.length ? `    nameFileIdTable:\n${slices.map((s) => `      ${s.name}: ${internalId(`${guid}:${s.name}`)}`).join('\n')}` : '    nameFileIdTable: {}',
    '  userData: ',
    '  assetBundleName: ',
    '  assetBundleVariant: ',
    '',
  ].join('\n');
}

/** Import settings for one sprite PNG. */
export const spriteMeta = (guid: string, ppu: number) => textureMeta(guid, ppu, 1);

/**
 * Import settings for a sprite sheet, sliced into named sprites. `cells` are in image coordinates (top-left origin);
 * Unity measures from the bottom-left, so the rows are flipped here.
 */
export function sheetMeta(guid: string, ppu: number, sheetHeight: number, cells: SheetSlice[]): string {
  return textureMeta(guid, ppu, 2, cells.map((c) => ({ ...c, y: sheetHeight - c.y - c.height })));
}

// ---------------------------------------------------------------- tar (ustar) and .unitypackage

const TAR_MTIME = Math.floor(Date.UTC(2026, 0, 1) / 1000);

function tarHeader(name: string, size: number, type: '0' | '5'): Buffer {
  const h = Buffer.alloc(512);
  const put = (s: string, off: number, len: number) => h.write(s.slice(0, len), off, len, 'ascii');
  const octal = (n: number, len: number) => n.toString(8).padStart(len - 1, '0') + '\0';
  put(name, 0, 100);
  put(type === '5' ? '0000755\0' : '0000644\0', 100, 8);
  put(octal(0, 8), 108, 8);
  put(octal(0, 8), 116, 8);
  put(octal(size, 12), 124, 12);
  put(octal(TAR_MTIME, 12), 136, 12);
  h.fill(0x20, 148, 156); // checksum counts as spaces while it is summed
  put(type, 156, 1);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

export function tar(entries: { name: string; data?: Buffer | string }[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    if (e.data === undefined) { parts.push(tarHeader(e.name.endsWith('/') ? e.name : `${e.name}/`, 0, '5')); continue; }
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    parts.push(tarHeader(e.name, data.length, '0'), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

/** A .unitypackage holding files at their Assets/… paths, each with its .meta. */
export function unityPackage(files: { path: string; guid: string; data: Buffer; meta?: string }[]): Buffer {
  const entries: { name: string; data?: Buffer | string }[] = [];
  for (const f of files) {
    entries.push({ name: `${f.guid}/` }, { name: `${f.guid}/asset`, data: f.data }, ...(f.meta === undefined ? [] : [{ name: `${f.guid}/asset.meta`, data: f.meta }]), { name: `${f.guid}/pathname`, data: f.path });
  }
  return gzipSync(tar(entries), { level: 9 });
}
