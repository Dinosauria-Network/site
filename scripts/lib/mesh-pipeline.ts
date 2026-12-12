/**
 * mesh-pipeline.ts
 *
 * Shared geometry utilities for turning a raw scientific surface scan (binary
 * STL) into a web-ready GLB: parse → orient → weld → decimate → normals →
 * quantise. Deliberately dependency-light on the runtime side (gltf-transform
 * and meshoptimizer are devDependencies, only used at build/import time).
 *
 * Conventions
 * - Scans are Z-up (they come from scanner/photogrammetry pipelines). We bake
 *   a -90° X rotation so the exported GLB is glTF-standard Y-up.
 * - The model is centred on its bounding-box centre and scaled so its longest
 *   axis is exactly 1.0 glTF unit. Absolute size is metadata, not geometry, so
 *   the viewer can frame every specimen identically and we never imply a scale
 *   we have not verified.
 */

import { Document, NodeIO } from '@gltf-transform/core';
import { KHRMaterialsPBRSpecularGlossiness, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, prune, quantize } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

export interface RawMesh {
  /** Triangle soup: 9 floats per triangle (x,y,z per vertex). */
  positions: Float32Array;
  triangleCount: number;
  /** True when the STL declared an ASCII payload. */
  ascii: boolean;
}

/** Parse a binary STL. ASCII STL is rejected with a clear message. */
export function readStl(buf: Buffer): RawMesh {
  if (buf.length < 84) throw new Error('STL file is too small to be valid');

  const triangleCount = buf.readUInt32LE(80);
  const expected = 84 + triangleCount * 50;
  const head = buf.subarray(0, 5).toString('ascii');

  if (head === 'solid' && buf.length !== expected) {
    throw new Error(
      'This looks like ASCII STL. Re-export it as binary STL (or GLB) before importing.'
    );
  }
  if (buf.length !== expected) {
    throw new Error(
      `Binary STL length mismatch: header declares ${triangleCount} triangles ` +
        `(${expected} bytes) but file is ${buf.length} bytes`
    );
  }

  const positions = new Float32Array(triangleCount * 9);
  for (let i = 0; i < triangleCount; i++) {
    // 84-byte header + per-triangle: 12-byte normal, then 3 × 12-byte vertices
    const base = 84 + i * 50 + 12;
    for (let f = 0; f < 9; f++) positions[i * 9 + f] = buf.readFloatLE(base + f * 4);
  }
  return { positions, triangleCount, ascii: false };
}

// --- GLB input ---------------------------------------------------------------
// Some sources publish GLB instead of STL (e.g. Smithsonian 3D Digitization
// via 3d-api.si.edu). Reading them through the same pipeline keeps one
// decimation/AO/poster path: expand the indexed geometry (with node world
// transforms baked) into the triangle soup the rest of the pipeline expects.
// Draco-compressed primitives are rejected — use the uncompressed file.

type Mat4 = number[]; // column-major, glTF convention

function mat4Identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function mat4FromTRS(t: number[], q: number[], s: number[]): Mat4 {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

function mat4ApplyPoint(m: Mat4, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/** Read a .glb file into the same triangle-soup shape as {@link readStl}. */
export async function readGlb(filePath: string): Promise<RawMesh> {
  const io = new NodeIO().registerExtensions([KHRMeshQuantization, KHRMaterialsPBRSpecularGlossiness]);
  const doc = await io.read(filePath);
  const chunks: number[][] = [];
  let triangleCount = 0;

  function visit(node: { getTranslation(): number[]; getRotation(): number[]; getScale(): number[]; getMatrix(): number[] | null; getMesh(): unknown; listChildren(): unknown[] }, parent: Mat4) {
    const local = node.getMatrix() ?? mat4FromTRS(node.getTranslation(), node.getRotation(), node.getScale());
    const world = mat4Multiply(parent, Array.from(local));
    const mesh = node.getMesh() as null | { listPrimitives(): Array<{ getMode(): number; getIndices(): { getArray(): ArrayLike<number> } | null; getAttribute(name: string): { getArray(): ArrayLike<number> } | null; getExtension?(name: string): unknown }> };
    if (mesh) {
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4) throw new Error(`Unsupported GLB primitive mode ${prim.getMode()} (want TRIANGLES=4)`);
        if (prim.getExtension?.("KHR_draco_mesh_compression")) {
          throw new Error("Draco-compressed GLB primitives are not supported — re-export without Draco.");
        }
        const posAttr = prim.getAttribute("POSITION");
        if (!posAttr) continue;
        const pos = Float32Array.from(posAttr.getArray() as ArrayLike<number>);
        const idxAttr = prim.getIndices();
        const indices = idxAttr ? Array.from(idxAttr.getArray() as ArrayLike<number>) : Array.from({ length: pos.length / 3 }, (_, i) => i);
        if (indices.length % 3 !== 0) throw new Error("GLB primitive index count is not divisible by 3");
        const soup: number[] = [];
        for (const index of indices) {
          const [x, y, z] = mat4ApplyPoint(world, pos[index * 3], pos[index * 3 + 1], pos[index * 3 + 2]);
          soup.push(x, y, z);
        }
        chunks.push(soup);
        triangleCount += indices.length / 3;
      }
    }
    for (const child of node.listChildren()) {
      visit(child as never, world);
    }
  }

  const scenes = doc.getRoot().listScenes();
  for (const scene of scenes) {
    for (const child of scene.listChildren()) visit(child as never, mat4Identity());
  }
  if (triangleCount === 0) throw new Error("No triangle primitives found in GLB — is the geometry under a scene node?");

  const positions = new Float32Array(triangleCount * 9);
  let off = 0;
  for (const soup of chunks) {
    positions.set(soup, off);
    off += soup.length;
  }
  return { positions, triangleCount, ascii: false };
}

function rotateX(p: Float32Array, degrees: number): Float32Array {
  const rad = (degrees * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const y = p[i + 1];
    const z = p[i + 2];
    out[i] = x;
    out[i + 1] = y * c - z * s;
    out[i + 2] = y * s + z * c;
  }
  return out;
}

function rotateYAxis(p: Float32Array, degrees: number): Float32Array {
  const rad = (degrees * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const z = p[i + 2];
    out[i] = x * c + z * s;
    out[i + 1] = p[i + 1];
    out[i + 2] = -x * s + z * c;
  }
  return out;
}

function rotateZAxis(p: Float32Array, degrees: number): Float32Array {
  const rad = (degrees * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const y = p[i + 1];
    out[i] = x * c - y * s;
    out[i + 1] = x * s + y * c;
    out[i + 2] = p[i + 2];
  }
  return out;
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
  extents: [number, number, number];
  centre: [number, number, number];
}

export function bounds(positions: Float32Array): Bounds {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    extents: [maxX - minX, maxY - minY, maxZ - minZ],
    centre: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
  };
}

/**
 * Bake orientation + normalisation into the geometry so every GLB is Y-up,
 * centred on the origin, and 1.0 units along its longest axis.
 */
export function normalise(
  soup: Float32Array,
  opts: { rotateX?: number; rotateY?: number; rotateZ?: number; alignLongAxis?: boolean } = {}
): Float32Array {
  let p = soup;
  if (opts.rotateX) p = rotateX(p, opts.rotateX);

  // Put the specimen's longest horizontal axis on X so the default camera orbit
  // shows a profile rather than a head-on view of every model.
  if (opts.alignLongAxis !== false) {
    const b = bounds(p);
    if (b.extents[2] > b.extents[0] * 1.05) p = rotateYAxis(p, 90);
  }
  if (opts.rotateY) p = rotateYAxis(p, opts.rotateY);
  if (opts.rotateZ) p = rotateZAxis(p, opts.rotateZ);

  const b = bounds(p);
  const longest = Math.max(...b.extents) || 1;
  const scale = 1 / longest;
  const [cx, cy, cz] = b.centre;
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    out[i] = (p[i] - cx) * scale;
    out[i + 1] = (p[i + 1] - cy) * scale;
    out[i + 2] = (p[i + 2] - cz) * scale;
  }
  return out;
}

/**
 * Weld coincident vertices. Scanner output is usually already dense/unindexed;
 * welding is what lets the simplifier collapse triangles instead of leaving
 * 1.2M loose vertices behind.
 */
export function weld(
  soup: Float32Array,
  epsilon = 1e-6
): { positions: Float32Array; indices: Uint32Array } {
  const vertexCount = soup.length / 3;
  const map = new Map<string, number>();
  const positions: number[] = [];
  const indices = new Uint32Array(vertexCount);
  const inv = 1 / epsilon;

  for (let v = 0; v < vertexCount; v++) {
    const x = Math.round(soup[v * 3] * inv);
    const y = Math.round(soup[v * 3 + 1] * inv);
    const z = Math.round(soup[v * 3 + 2] * inv);
    const key = `${x},${y},${z}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      positions.push(soup[v * 3], soup[v * 3 + 1], soup[v * 3 + 2]);
      map.set(key, idx);
    }
    indices[v] = idx;
  }

  return { positions: new Float32Array(positions), indices };
}

export interface SimplifiedMesh {
  positions: Float32Array;
  indices: Uint32Array;
  normals: Float32Array;
  triangles: number;
  vertices: number;
  /**
   * Per-vertex ambient occlusion in [0,1] (1 = fully open), written to the GLB
   * as COLOR_0. Optional: only `computeOcclusion()` fills it.
   */
  ao?: Float32Array;
}

/** Area-weighted smooth vertex normals. */
export function computeNormals(
  positions: Float32Array,
  indices: Uint32Array
): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const v of [a, b, c]) {
      normals[v] += nx;
      normals[v + 1] += ny;
      normals[v + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

/** Drop vertices no triangle references after simplification. */
function compact(
  positions: Float32Array,
  indices: Uint32Array
): { positions: Float32Array; indices: Uint32Array } {
  const remap = new Int32Array(positions.length / 3).fill(-1);
  const kept: number[] = [];
  const next = new Uint32Array(indices.length);
  let cursor = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (remap[v] === -1) {
      remap[v] = cursor++;
      kept.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
    }
    next[i] = remap[v];
  }
  return { positions: new Float32Array(kept), indices: next };
}

export async function simplify(
  positions: Float32Array,
  indices: Uint32Array,
  targetTriangles: number,
  errorTolerance = 0.01
): Promise<SimplifiedMesh> {
  await MeshoptSimplifier.ready;
  const targetIndexCount = Math.min(indices.length, targetTriangles * 3);
  const [simplified] = MeshoptSimplifier.simplify(
    indices,
    positions,
    3,
    targetIndexCount,
    errorTolerance,
    ['LockBorder']
  );
  const compacted = compact(positions, simplified);
  return {
    positions: compacted.positions,
    indices: compacted.indices,
    normals: computeNormals(compacted.positions, compacted.indices),
    triangles: compacted.indices.length / 3,
    vertices: compacted.positions.length / 3,
  };
}

export interface OcclusionOptions {
  /** Cells along the longest axis of the model (the model is 1.0 units long). */
  resolution?: number;
  /** Hemispherical occlusion radius, in model units (1.0 = the whole model). */
  radius?: number;
  /** Hemisphere ray count per vertex. */
  samples?: number;
  /** How much a fully occluded direction darkens: 1 - strength is the floor. */
  strength?: number;
  /** Laplacian smoothing passes over the vertex ring, to kill voxel stair-steps. */
  smoothPasses?: number;
  /** Hardest-darkness clamp; pure black crevices read as holes, not depth. */
  minAO?: number;
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Bake per-vertex ambient occlusion.
 *
 * Photogrammetry scans are nearly Lambertian and are lit here by a broad
 * environment, so without occlusion every bump and every crevice receives the
 * same amount of light: a skull reads as "a great rock". Baked AO restores the
 * thing the eye actually uses to parse form — crevices darker than ridges.
 *
 * The occluder is a voxelised copy of the mesh (cheap, and it cannot miss the
 * surface the way a BVH with baked normals can). Each vertex fires a fixed
 * cosine-weighted hemisphere of rays and darkens in proportion to how much of
 * that hemisphere is blocked nearby, with a distance falloff so a far wall
 * counts less than an adjacent one.
 *
 * Runs at import time only; the result is 3 bytes per vertex in the GLB.
 */
export function computeOcclusion(
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float32Array,
  opts: OcclusionOptions = {}
): Float32Array {
  const resolution = opts.resolution ?? 192;
  const samples = opts.samples ?? 26;
  const strength = opts.strength ?? 0.92;
  const smoothPasses = opts.smoothPasses ?? 2;
  const minAO = opts.minAO ?? 0.16;
  const vertexCount = positions.length / 3;

  const b = bounds(positions);
  const longest = Math.max(b.extents[0], b.extents[1], b.extents[2]) || 1;
  const cell = longest / resolution;
  const radius = opts.radius ?? longest * 0.24;
  const margin = cell * 2;

  const ox = b.min[0] - margin;
  const oy = b.min[1] - margin;
  const oz = b.min[2] - margin;
  const nx = Math.max(1, Math.ceil((b.extents[0] + margin * 2) / cell));
  const ny = Math.max(1, Math.ceil((b.extents[1] + margin * 2) / cell));
  const nz = Math.max(1, Math.ceil((b.extents[2] + margin * 2) / cell));
  const plane = nx * ny;

  // --- 1. Voxelise the surface -------------------------------------------
  // A cell is marked when the triangle's plane crosses it AND the cell lies
  // inside the triangle's bounding box. That is conservative (it can mark a
  // few cells the triangle merely grazes) but it can never leave a hole,
  // which is the failure mode that shows up as bright specks of light.
  const grid = new Uint8Array(nx * ny * nz);
  const half = cell / 2;
  const tris = indices.length / 3;

  for (let t = 0; t < tris; t++) {
    const ia = indices[t * 3] * 3;
    const ib = indices[t * 3 + 1] * 3;
    const ic = indices[t * 3 + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nX = e1y * e2z - e1z * e2y;
    let nY = e1z * e2x - e1x * e2z;
    let nZ = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nX, nY, nZ);
    if (nl < 1e-18) continue; // degenerate sliver cannot occlude anything
    nX /= nl;
    nY /= nl;
    nZ /= nl;

    const planeD = nX * ax + nY * ay + nZ * az;
    // Half-thickness of the cell measured along the plane normal: exact
    // because a linear function extreme over a box sits on a corner.
    const slab = half * (Math.abs(nX) + Math.abs(nY) + Math.abs(nZ));

    const gx0 = clampInt(Math.floor((Math.min(ax, bx, cx) - ox) / cell), 0, nx - 1);
    const gx1 = clampInt(Math.floor((Math.max(ax, bx, cx) - ox) / cell), 0, nx - 1);
    const gy0 = clampInt(Math.floor((Math.min(ay, by, cy) - oy) / cell), 0, ny - 1);
    const gy1 = clampInt(Math.floor((Math.max(ay, by, cy) - oy) / cell), 0, ny - 1);
    const gz0 = clampInt(Math.floor((Math.min(az, bz, cz) - oz) / cell), 0, nz - 1);
    const gz1 = clampInt(Math.floor((Math.max(az, bz, cz) - oz) / cell), 0, nz - 1);

    for (let iz = gz0; iz <= gz1; iz++) {
      const nZPz = nZ * (oz + (iz + 0.5) * cell);
      for (let iy = gy0; iy <= gy1; iy++) {
        const rowBase = nx * (iy + ny * iz);
        const base = nY * (oy + (iy + 0.5) * cell) + nZPz - planeD;
        for (let ix = gx0; ix <= gx1; ix++) {
          const sd = base + nX * (ox + (ix + 0.5) * cell);
          if (sd > slab || sd < -slab) continue;
          grid[rowBase + ix] = 1;
        }
      }
    }
  }

  // --- 2. Close one-voxel gaps -------------------------------------------
  // Rays are cheap; watertightness is not. One 6-neighbour dilation removes
  // the pinholes left where a triangle cuts a cell corner diagonally.
  const filled: number[] = [];
  for (let i = 0; i < grid.length; i++) if (grid[i]) filled.push(i);
  const solid = new Uint8Array(grid.length);
  solid.set(grid);
  const planeStride = plane;
  for (let k = 0; k < filled.length; k++) {
    const idx = filled[k];
    const ix = idx % nx;
    const rest = (idx - ix) / nx;
    const iy = rest % ny;
    const iz = (rest - iy) / ny;
    if (ix > 0) solid[idx - 1] = 1;
    if (ix < nx - 1) solid[idx + 1] = 1;
    if (iy > 0) solid[idx - nx] = 1;
    if (iy < ny - 1) solid[idx + nx] = 1;
    if (iz > 0) solid[idx - planeStride] = 1;
    if (iz < nz - 1) solid[idx + planeStride] = 1;
  }

  // --- 3. Fire the hemisphere --------------------------------------------
  // Cosine-weighted Fibonacci hemisphere: uniform in the unit disk, lifted to
  // the sphere, which is exactly the cosine distribution.
  const dirs = new Float32Array(samples * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < samples; i++) {
    const r = Math.sqrt((i + 0.5) / samples) * 0.94;
    const theta = i * golden;
    const dx = r * Math.cos(theta);
    const dy = r * Math.sin(theta);
    dirs[i * 3] = dx;
    dirs[i * 3 + 1] = dy;
    dirs[i * 3 + 2] = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
  }

  const ao = new Float32Array(vertexCount);
  const start = cell * 2.5; // clear our own dilated shell
  const maxSteps = Math.max(1, Math.ceil((radius - start) / cell));
  const invRadius = 1 / radius;

  for (let v = 0; v < vertexCount; v++) {
    const vx = positions[v * 3], vy = positions[v * 3 + 1], vz = positions[v * 3 + 2];
    let nX = normals[v * 3], nY = normals[v * 3 + 1], nZ = normals[v * 3 + 2];
    const nl = Math.hypot(nX, nY, nZ);
    if (nl < 1e-12) {
      ao[v] = 1;
      continue;
    }
    nX /= nl;
    nY /= nl;
    nZ /= nl;

    // Orthonormal tangent frame around the vertex normal.
    let tx: number, ty: number, tz: number;
    if (Math.abs(nX) < 0.9) {
      tx = 0;
      ty = nZ;
      tz = -nY;
    } else {
      tx = -nZ;
      ty = 0;
      tz = nX;
    }
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    const bX = nY * tz - nZ * ty;
    const bY = nZ * tx - nX * tz;
    const bZ = nX * ty - nY * tx;

    // Rotate the kernel per vertex so the sample pattern never lines up with
    // the voxel grid and produces visible banding.
    const spin = ((Math.sin(v * 12.9898) * 43758.5453) % 1) * Math.PI * 2;
    const cs = Math.cos(spin);
    const sn = Math.sin(spin);

    let occ = 0;
    for (let s = 0; s < samples; s++) {
      const dx = dirs[s * 3];
      const dy = dirs[s * 3 + 1];
      const dz = dirs[s * 3 + 2];
      const rx = dx * cs - dy * sn;
      const ry = dx * sn + dy * cs;
      // local → world
      const wX = tx * rx + bX * ry + nX * dz;
      const wY = ty * rx + bY * ry + nY * dz;
      const wZ = tz * rx + bZ * ry + nZ * dz;

      for (let step = 1; step <= maxSteps; step++) {
        const dist = start + step * cell;
        const px = vx + wX * dist;
        const py = vy + wY * dist;
        const pz = vz + wZ * dist;
        const gx = Math.floor((px - ox) / cell);
        if (gx < 0 || gx >= nx) break;
        const gy = Math.floor((py - oy) / cell);
        if (gy < 0 || gy >= ny) break;
        const gz = Math.floor((pz - oz) / cell);
        if (gz < 0 || gz >= nz) break;
        if (solid[gx + nx * (gy + ny * gz)]) {
          occ += Math.max(0, 1 - dist * invRadius);
          break;
        }
      }
    }

    ao[v] = Math.max(minAO, 1 - strength * (occ / samples));
  }

  // --- 4. Smooth across the vertex ring ----------------------------------
  // Voxel occlusion is blocky at cell scale; two Laplacian passes turn it into
  // the soft, continuous falloff the eye expects from real occlusion.
  for (let pass = 0; pass < smoothPasses; pass++) {
    const sum = new Float32Array(vertexCount);
    const count = new Float32Array(vertexCount);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], bb = indices[i + 1], c = indices[i + 2];
      sum[a] += ao[bb] + ao[c];
      sum[bb] += ao[a] + ao[c];
      sum[c] += ao[a] + ao[bb];
      count[a] += 2;
      count[bb] += 2;
      count[c] += 2;
    }
    for (let v = 0; v < vertexCount; v++) {
      if (count[v] === 0) continue;
      // 0.55 × self keeps some of the vertex's own value, so thin spikes do
      // not get washed out by their surroundings.
      const blended = ao[v] * 0.55 + (sum[v] / count[v]) * 0.45;
      ao[v] = Math.max(minAO, Math.min(1, blended));
    }
  }

  return ao;
}

export async function writeGlb(mesh: SimplifiedMesh, outPath: string): Promise<number> {
  // gltf-transform types accessors as ArrayBuffer-backed views; the DOM lib
  // widens our arrays to ArrayBufferLike, hence the casts below.
  const doc = new Document();
  const buffer = doc.createBuffer();
  const prim = doc.createPrimitive();
  prim.setAttribute(
    'POSITION',
    doc.createAccessor().setType('VEC3').setArray(mesh.positions as unknown as Float32Array<ArrayBuffer>).setBuffer(buffer)
  );
  prim.setAttribute(
    'NORMAL',
    doc.createAccessor().setType('VEC3').setArray(mesh.normals as unknown as Float32Array<ArrayBuffer>).setBuffer(buffer)
  );
  if (mesh.ao) {
    // three enables material.vertexColors automatically when COLOR_0 exists
    // and multiplies it into the base colour, so AO is stored as plain linear
    // RGB — no material flag needed on the glTF side.
    const colors = new Float32Array(mesh.ao.length * 3);
    for (let v = 0; v < mesh.ao.length; v++) {
      const value = Math.max(0, Math.min(1, mesh.ao[v]));
      colors[v * 3] = value;
      colors[v * 3 + 1] = value;
      colors[v * 3 + 2] = value;
    }
    prim.setAttribute(
      'COLOR_0',
      doc
        .createAccessor()
        .setType('VEC3')
        .setArray(colors as unknown as Float32Array<ArrayBuffer>)
        .setBuffer(buffer)
    );
  }

  prim.setIndices(
    doc.createAccessor().setType('SCALAR').setArray(mesh.indices as unknown as Uint32Array<ArrayBuffer>).setBuffer(buffer)
  );
  // Bone-ish warm grey. Deliberately bright: baked occlusion now supplies the
  // dark end, and an albedo low enough to look right *without* AO would crush
  // the crevices into black once it is multiplied in.
  const material = doc
    .createMaterial('specimen')
    .setBaseColorFactor([0.82, 0.795, 0.735, 1])
    .setRoughnessFactor(0.72)
    .setMetallicFactor(0)
    // Scans are surfaces, not watertight solids: without double-sided rendering
    // the mesh disappears when you orbit behind it.
    .setDoubleSided(true);
  prim.setMaterial(material);

  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  doc.getRoot().getAsset().generator = 'dinosauria.net models:import';

  await doc.transform(
    dedup(),
    prune(),
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8 })
  );

  // Without the extension registered the quantised accessors would be written
  // without their KHR_mesh_quantization declaration and render as garbage.
  const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
  await io.write(outPath, doc);

  // Read the file back: catches dropped extensions (e.g. a quantised accessor
  // written without KHR_mesh_quantization) and truncated writes before a model
  // ever reaches public/.
  const check = await io.read(outPath);
  const written = check.getRoot().listMeshes()[0]?.listPrimitives()[0];
  if (!written) throw new Error('Round-trip check failed: no primitive in written GLB');
  const pos = written.getAttribute('POSITION');
  const idx = written.getIndices();
  if (!pos || !idx) throw new Error('Round-trip check failed: missing POSITION or indices');
  if (mesh.ao && !written.getAttribute('COLOR_0')) {
    throw new Error('Round-trip check failed: baked occlusion (COLOR_0) was dropped on write');
  }

  return (await import('node:fs')).statSync(outPath).size;
}

/**
 * Orthographic software rasteriser used for the poster image (shown while the
 * GLB downloads). Painter's algorithm + per-face lambert shading is plenty for
 * a still, and keeps the build free of a headless GL dependency. The baked
 * occlusion is interpolated per pixel so the still and the live model agree.
 */
export function renderPoster(
  mesh: { positions: Float32Array; indices: Uint32Array; ao?: Float32Array },
  opts: { width?: number; height?: number; yaw?: number; pitch?: number; background?: [number, number, number] } = {}
): { data: Buffer; width: number; height: number } {
  const W = opts.width ?? 1200;
  const H = opts.height ?? 800;
  const yaw = ((opts.yaw ?? 35) * Math.PI) / 180;
  const pitch = ((opts.pitch ?? -18) * Math.PI) / 180;
  // Matches .genus-fossil-map in public/css/main.css so the poster and the
  // live canvas are the same surface — no flash when the GLB takes over.
  const bg = opts.background ?? [233, 230, 222];

  const { positions, indices } = mesh;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);

  // rotate: yaw about Y, then pitch about X
  const rot = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    rot[i] = x1;
    rot[i + 1] = y * cp - z1 * sp;
    rot[i + 2] = y * sp + z1 * cp;
  }

  const tris = indices.length / 3;
  const depth = new Float32Array(tris);
  const order = new Uint32Array(tris);
  for (let t = 0; t < tris; t++) {
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3;
    depth[t] = (rot[a + 2] + rot[b + 2] + rot[c + 2]) / 3;
    order[t] = t;
  }
  const sorted = Array.from(order).sort((a, b) => depth[a] - depth[b]);

  // fit to frame (longest projected axis)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < rot.length; i += 3) {
    if (rot[i] < minX) minX = rot[i];
    if (rot[i] > maxX) maxX = rot[i];
    if (rot[i + 1] < minY) minY = rot[i + 1];
    if (rot[i + 1] > maxY) maxY = rot[i + 1];
  }
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  const scale = Math.min(W / spanX, H / spanY) * 0.86;
  const cx = (minX + maxX) / 2;
  const cyy = (minY + maxY) / 2;

  const data = Buffer.alloc(W * H * 3);
  for (let i = 0; i < data.length; i += 3) {
    data[i] = bg[0];
    data[i + 1] = bg[1];
    data[i + 2] = bg[2];
  }
  const zbuf = new Float32Array(W * H).fill(-Infinity);

  const light = [-0.35, 0.65, 0.68];
  const llen = Math.hypot(light[0], light[1], light[2]);
  const base = [218, 212, 198];
  const ao = mesh.ao;

  for (let k = 0; k < tris; k++) {
    const t = sorted[k];
    const ia = indices[t * 3] * 3, ib = indices[t * 3 + 1] * 3, ic = indices[t * 3 + 2] * 3;
    const ax = (rot[ia] - cx) * scale + W / 2;
    const ay = H / 2 - (rot[ia + 1] - cyy) * scale;
    const bx = (rot[ib] - cx) * scale + W / 2;
    const by = H / 2 - (rot[ib + 1] - cyy) * scale;
    const cx2 = (rot[ic] - cx) * scale + W / 2;
    const cy2 = H / 2 - (rot[ic + 1] - cyy) * scale;

    const area = (bx - ax) * (cy2 - ay) - (cx2 - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) continue;

    // face normal in view space
    const e1x = rot[ib] - rot[ia], e1y = rot[ib + 1] - rot[ia + 1], e1z = rot[ib + 2] - rot[ia + 2];
    const e2x = rot[ic] - rot[ia], e2y = rot[ic + 1] - rot[ia + 1], e2z = rot[ic + 2] - rot[ia + 2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const lambert = Math.max(0, (nx * light[0] + ny * light[1] + nz * light[2]) / llen);
    // Directional term gives large-scale form; the baked occlusion supplies the
    // small-scale contrast that makes a crevice read as a crevice.
    const shade = 0.26 + 0.86 * lambert;

    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx2)));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx2)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy2)));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy2)));
    if (x1 < x0 || y1 < y0) continue;

    const aoA = ao ? ao[ia / 3] : 1;
    const aoB = ao ? ao[ib / 3] : 1;
    const aoC = ao ? ao[ic / 3] : 1;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const w0 = ((bx - x) * (cy2 - y) - (cx2 - x) * (by - y)) / area;
        const w1 = ((cx2 - x) * (ay - y) - (ax - x) * (cy2 - y)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * rot[ia + 2] + w1 * rot[ib + 2] + w2 * rot[ic + 2];
        const idx = y * W + x;
        if (z <= zbuf[idx]) continue;
        zbuf[idx] = z;
        const occl = ao
          ? 0.28 + 0.72 * (w0 * aoA + w1 * aoB + w2 * aoC)
          : 1;
        const level = shade * occl;
        data[idx * 3] = Math.min(255, base[0] * level);
        data[idx * 3 + 1] = Math.min(255, base[1] * level);
        data[idx * 3 + 2] = Math.min(255, base[2] * level);
      }
    }
  }

  return { data, width: W, height: H };
}
