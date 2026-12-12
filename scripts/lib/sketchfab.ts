/**
 * Sketchfab helpers for the fossil-model importer and the mount sweep.
 *
 * Search is public; downloading a model's source file requires a personal API
 * token with download access (SKETCHFAB_TOKEN). The token is never logged.
 */

import fs from "fs";
import path from "path";
import type { ModelLicenceId } from "../../lib/fossil-models";

export interface SketchfabModel {
  uid: string;
  name: string;
  description: string;
  faceCount: number;
  vertexCount: number;
  username: string;
  displayName: string;
  licenceLabel: string;
  licenceSlug: string;
  pageUrl: string;
  downloadable: boolean;
}

interface SketchfabApiModel {
  uid: string;
  name?: string;
  description?: string;
  faceCount?: number;
  vertexCount?: number;
  isDownloadable?: boolean;
  user?: { username?: string; displayName?: string };
  license?: { label?: string; slug?: string };
}

const API = "https://api.sketchfab.com/v3";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Map a Sketchfab licence label onto our allowlist. Returns null for NC/ND. */
export function mapSketchfabLicence(label: string): ModelLicenceId | null {
  switch (label) {
    case "CC0 Public Domain":
      return "cc0-1.0";
    case "CC Attribution":
      return "cc-by-4.0";
    case "CC Attribution-ShareAlike":
      return "cc-by-sa-4.0";
    default:
      return null;
  }
}

async function api<T>(url: string, token?: string): Promise<T> {
  const headers: Record<string, string> = { "User-Agent": "DinosauriaNetwork-model-import/1.0" };
  if (token) headers.Authorization = `Token ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Sketchfab ${res.status} ${res.statusText} for ${url.replace(/token=[^&]+/, "token=…")}`);
  return (await res.json()) as T;
}

export async function sketchfabModel(uid: string): Promise<SketchfabModel> {
  const d = await api<SketchfabApiModel>(`${API}/models/${uid}`);
  return {
    uid: d.uid,
    name: d.name ?? "",
    description: d.description ?? "",
    faceCount: d.faceCount ?? 0,
    vertexCount: d.vertexCount ?? 0,
    username: d.user?.username ?? "",
    displayName: d.user?.displayName ?? d.user?.username ?? "",
    licenceLabel: d.license?.label ?? "",
    licenceSlug: d.license?.slug ?? "",
    pageUrl: `https://sketchfab.com/3d-models/${uid}`,
    downloadable: d.isDownloadable === true,
  };
}

export interface SketchfabSearchResult extends SketchfabModel {
  /** True when the model's title mentions the searched genus. */
  titleMatches: boolean;
}

export async function searchSketchfab(
  query: string,
  options: { count?: number; cursor?: string; token?: string } = {}
): Promise<{ results: SketchfabSearchResult[]; next: string | null }> {
  const params = new URLSearchParams({ type: "models", q: query, downloadable: "true", count: String(options.count ?? 24) });
  if (options.cursor) params.set("cursor", options.cursor);
  const token = options.token ?? process.env.SKETCHFAB_TOKEN;
  const d = await api<{ results: SketchfabApiModel[]; next?: string | null }>(`${API}/search?${params}`, token);
  const results = (d.results ?? []).map((m) => ({
    uid: m.uid,
    name: m.name ?? "",
    description: m.description ?? "",
    faceCount: m.faceCount ?? 0,
    vertexCount: m.vertexCount ?? 0,
    username: m.user?.username ?? "",
    displayName: m.user?.displayName ?? m.user?.username ?? "",
    licenceLabel: m.license?.label ?? "",
    licenceSlug: m.license?.slug ?? "",
    pageUrl: `https://sketchfab.com/3d-models/${m.uid}`,
    downloadable: m.isDownloadable === true,
    titleMatches: m.name ? new RegExp(`(?<![a-z])${escapeRegExp(query)}(?![a-z])`, "i").test(m.name) : false,
  }));
  return { results, next: d.next ?? null };
}

/**
 * Download the source GLB for a model. Returns the local path under
 * `.cache/models/`. Requires SKETCHFAB_TOKEN; the API hands back short-lived
 * signed URLs, so the file is streamed to disk immediately.
 */
export async function sketchfabDownload(uid: string, token = process.env.SKETCHFAB_TOKEN): Promise<string> {
  if (!token) throw new Error("SKETCHFAB_TOKEN is not set — add it to .env to download Sketchfab models.");
  const d = await api<{ glb?: { url?: string; size?: number }; gltf?: { url?: string } }>(
    `${API}/models/${uid}/download`,
    token
  );
  const url = d.glb?.url ?? d.gltf?.url;
  if (!url) throw new Error(`Sketchfab returned no GLB for ${uid} (the model may only ship USDZ).`);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const dir = path.join(process.cwd(), ".cache", "models");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sketchfab-${uid}.glb`);
  fs.writeFileSync(file, buf);
  return file;
}
