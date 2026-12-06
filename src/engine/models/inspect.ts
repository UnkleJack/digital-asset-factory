// Reading a 3D model file just far enough to say true things about it (owner, 2026-12-05, item 9). Nothing is
// rendered or converted: the file is sold as it came. What is counted comes from the file's own tables, so every
// figure on the contact sheet is a fact about the file, never a guess. FBX is a closed format; for it only the
// version is read, and the sheet says the inside was not inspected.

export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'fbx'] as const;
export type ModelFormat = (typeof MODEL_FORMATS)[number];
export const MAX_MODEL_BYTES = 15 * 1024 * 1024;

export interface ModelStats {
  format: ModelFormat;
  /** Triangles in the meshes (quads and larger faces counted as the triangles they split into). Null when not readable (FBX). */
  triangles: number | null;
  vertices: number | null;
  materials: number | null;
  textures: number | null;
  animations: number | null;
  /** Size of the box around the mesh, x y z in the file's own units (before any scene transforms). */
  size: [number, number, number] | null;
  /** Plain-language things the buyer or the seller should know. */
  notes: string[];
  fbxVersion?: number;
}

export type Inspected = { ok: true; stats: ModelStats } | { ok: false; error: string };

export const formatOf = (fileName: string): ModelFormat | null => {
  const ext = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return (MODEL_FORMATS as readonly string[]).includes(ext ?? '') ? (ext as ModelFormat) : null;
};

const round = (n: number) => Math.round(n * 1000) / 1000;

interface Gltf {
  asset?: { version?: string };
  buffers?: { uri?: string; byteLength?: number }[];
  images?: { uri?: string; bufferView?: number }[];
  meshes?: { primitives?: { attributes?: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors?: { count?: number; min?: number[]; max?: number[] }[];
  materials?: unknown[];
  textures?: unknown[];
  animations?: unknown[];
}

function inspectGltf(g: Gltf, format: 'glb' | 'gltf', binLength: number | null): Inspected {
  if (!g.asset || String(g.asset.version ?? '').split('.')[0] !== '2') return { ok: false, error: 'Not a glTF 2.0 file (the asset version is missing or older).' };
  const notes: string[] = [];
  if (format === 'gltf') {
    const external = [...(g.buffers ?? []).map((b) => b.uri), ...(g.images ?? []).map((i) => i.uri)].filter((u): u is string => !!u && !u.startsWith('data:'));
    if (external.length) return { ok: false, error: `This .gltf points to separate files (${external.slice(0, 3).join(', ')}${external.length > 3 ? '…' : ''}) that are not part of the import. Export it as one .glb file instead.` };
  } else if (binLength === null && (g.buffers ?? []).some((b) => !b.uri)) {
    return { ok: false, error: 'The .glb says it has a binary section but has none.' };
  }
  const acc = g.accessors ?? [];
  let triangles = 0, vertices = 0, usable = true;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const mesh of g.meshes ?? []) for (const p of mesh.primitives ?? []) {
    const pos = p.attributes?.POSITION !== undefined ? acc[p.attributes.POSITION] : undefined;
    if (!pos?.count) { usable = false; continue; }
    vertices += pos.count;
    const mode = p.mode ?? 4;
    const n = p.indices !== undefined ? acc[p.indices]?.count ?? 0 : pos.count;
    if (mode === 4) triangles += Math.floor(n / 3);
    else if (mode === 5 || mode === 6) triangles += Math.max(0, n - 2);
    if (pos.min?.length === 3 && pos.max?.length === 3) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], pos.min[i]); hi[i] = Math.max(hi[i], pos.max[i]); }
  }
  if (!vertices) return { ok: false, error: 'The file has no mesh to sell: it contains no vertices.' };
  if (!usable) notes.push('Some parts have no readable positions and were not counted.');
  const size = Number.isFinite(lo[0]) ? ([round(hi[0] - lo[0]), round(hi[1] - lo[1]), round(hi[2] - lo[2])] as [number, number, number]) : null;
  return { ok: true, stats: { format, triangles, vertices, materials: g.materials?.length ?? 0, textures: g.textures?.length ?? 0, animations: g.animations?.length ?? 0, size, notes } };
}

function inspectObj(buf: Buffer): Inspected {
  const text = buf.toString('utf8');
  if (text.includes('\u0000')) return { ok: false, error: 'This does not look like a text .obj file (it contains binary data).' };
  let vertices = 0, triangles = 0, materialsFile = false;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const line of text.split('\n')) {
    const c = line.charCodeAt(0);
    if (c === 118 && line[1] === ' ') { // "v "
      const p = line.trim().split(/\s+/).slice(1, 4).map(Number);
      if (p.length === 3 && p.every(Number.isFinite)) { vertices++; for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); } }
    } else if (c === 102 && line[1] === ' ') { // "f "
      triangles += Math.max(0, line.trim().split(/\s+/).length - 1 - 2);
    } else if (line.startsWith('mtllib')) materialsFile = true;
  }
  if (!vertices || !triangles) return { ok: false, error: 'The file has no faces to sell: it contains no readable vertices and faces.' };
  const notes = materialsFile ? ['Its materials are in a separate .mtl file that is not part of the import. Colors and textures will not come with it.'] : [];
  return { ok: true, stats: { format: 'obj', triangles, vertices, materials: null, textures: null, animations: null, size: [round(hi[0] - lo[0]), round(hi[1] - lo[1]), round(hi[2] - lo[2])], notes } };
}

function inspectFbx(buf: Buffer): Inspected {
  const head = buf.subarray(0, 21).toString('latin1');
  if (head === 'Kaydara FBX Binary  \u0000') {
    const version = buf.length >= 27 ? buf.readUInt32LE(23) : 0;
    return { ok: true, stats: { format: 'fbx', triangles: null, vertices: null, materials: null, textures: null, animations: null, size: null, fbxVersion: version, notes: ['FBX is a closed format, so only its version is read. Triangle counts and animations are not inspected.'] } };
  }
  if (buf.subarray(0, 40).toString('latin1').startsWith('; FBX')) return { ok: true, stats: { format: 'fbx', triangles: null, vertices: null, materials: null, textures: null, animations: null, size: null, notes: ['This is a text FBX; its contents are not inspected.'] } };
  return { ok: false, error: 'This does not look like an FBX file.' };
}

/** Reads a model file. Returns what is true about it, or why it cannot be sold. */
export function inspectModel(buf: Buffer, fileName: string): Inspected {
  const format = formatOf(fileName);
  if (!format) return { ok: false, error: 'Not a .glb, .gltf, .obj or .fbx file.' };
  if (buf.byteLength > MAX_MODEL_BYTES) return { ok: false, error: `Larger than ${MAX_MODEL_BYTES / 1048576} MB.` };
  try {
    if (format === 'fbx') return inspectFbx(buf);
    if (format === 'obj') return inspectObj(buf);
    if (format === 'gltf') return inspectGltf(JSON.parse(buf.toString('utf8')) as Gltf, 'gltf', null);
    // .glb: 12-byte header, then chunks of [length, type, data]; the first must be JSON.
    if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'glTF') return { ok: false, error: 'Not a .glb file (it does not start with the glTF header).' };
    if (buf.readUInt32LE(4) !== 2) return { ok: false, error: `Unsupported glTF version ${buf.readUInt32LE(4)}; only version 2 is read.` };
    if (buf.readUInt32LE(8) !== buf.length) return { ok: false, error: 'The file is cut short or has extra data after its end (its stated length does not match).' };
    const jsonLen = buf.readUInt32LE(12);
    if (buf.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLen > buf.length) return { ok: false, error: 'The .glb\'s first section is not readable JSON.' };
    const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen)) as Gltf;
    let bin: number | null = null;
    const next = 20 + jsonLen + (4 - (jsonLen % 4)) % 4;
    if (next + 8 <= buf.length && buf.readUInt32LE(next + 4) === 0x004e4942) bin = buf.readUInt32LE(next);
    return inspectGltf(json, 'glb', bin);
  } catch (e) {
    return { ok: false, error: `The file could not be read: ${(e as Error).message.slice(0, 120)}` };
  }
}
