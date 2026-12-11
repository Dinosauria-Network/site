import fs from "fs";
import path from "path";

/**
 * 3D fossil models shown on genus pages.
 *
 * Data lives in `_data/fossil-models.json`, keyed by genus slug, rather than on
 * `genus.meta` — `genus-data.json` is generated, this file is curated by hand
 * (one row per imported scan, see `npm run models:import`).
 *
 * Only rows with `verified: true` are rendered. That flag is the scientific
 * gate: a human has to confirm the specimen belongs to this genus, that the
 * credit matches the source, and that the licence allows reuse. Same discipline
 * as `media_assets.reuseStatus` for news images — machine import never
 * self-certifies.
 */

export type ModelLicenceId = "cc0-1.0" | "public-domain" | "cc-by-2.5" | "cc-by-4.0" | "cc-by-sa-4.0" | "cc-by-sa-3.0-fr";

export type FossilElement =
  | "skull"
  | "jaw"
  | "teeth"
  | "vertebrae"
  | "postcrania"
  | "skeleton"
  | "endocast"
  | "other";

export interface FossilModelLicence {
  id: ModelLicenceId;
  name: string;
  url: string;
}

export interface FossilModel {
  /** Stable slug, unique per genus, e.g. `omnh-34557-cranium`. */
  id: string;
  label: string;
  element: FossilElement;
  /** Catalogue number of the scanned specimen. Required — no anonymous meshes. */
  specimen: string;
  /** Path under /public. */
  file: string;
  /** Still frame rendered from the decimated mesh, shown while the GLB loads. */
  poster: string;
  triangles: number;
  vertices: number;
  sizeBytes: number;
  scanMethod?: "photogrammetry" | "ct" | "laser" | "structured-light" | "unknown";
  /** Longest dimension in mm, only when the source publication states it. */
  realLengthMm?: number;
  /** Caveats rendered under the viewer so nobody over-reads the model. */
  notes?: string[];
  /**
   * Default `<model-viewer>` camera orbit, e.g. "90deg 76deg 80%".
   * Theta/phi pick which face you start on (a right-side scan needs a different
   * azimuth than a mounted skeleton) and the radius percentage frames long,
   * thin specimens so they fill the same box a near-cubic skull does.
   */
  cameraOrbit?: string;
  licence: FossilModelLicence;
  credit: string;
  source: {
    name: string;
    url: string;
    /** Where the mesh itself came from, when that differs from `name`. */
    fileUrl?: string;
  };
  importedAt: string;
  verified: boolean;
}

export type FossilModelIndex = Record<string, FossilModel[]>;

function loadIndex(): FossilModelIndex {
  // No module-level cache: this file is tiny, and a stale cache makes edits to
  // _data/fossil-models.json invisible until the dev server restarts.
  const file = path.join(process.cwd(), "_data", "fossil-models.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as FossilModelIndex;
  } catch {
    return {};
  }
}

/** Verified models for a genus, newest import first. Empty array when none. */
export function getModelsForGenus(slug: string): FossilModel[] {
  const rows = loadIndex()[slug];
  if (!rows?.length) return [];
  return rows.filter((m) => m.verified).sort((a, b) => a.label.localeCompare(b.label));
}

/** Every curated model, verified or not — used by the /models credits page. */
export function getAllModels(): { slug: string; model: FossilModel }[] {
  return Object.entries(loadIndex())
    .flatMap(([slug, rows]) => rows.filter((m) => m.verified).map((model) => ({ slug, model })))
    .sort((a, b) => a.slug.localeCompare(b.slug) || a.model.label.localeCompare(b.model.label));
}

export function getModelCount(): number {
  return getAllModels().length;
}

export const LICENCES: Record<ModelLicenceId, FossilModelLicence> = {
  "cc0-1.0": {
    id: "cc0-1.0",
    name: "CC0 1.0",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  "public-domain": {
    id: "public-domain",
    name: "Public domain",
    url: "https://creativecommons.org/publicdomain/mark/1.0/",
  },
  "cc-by-2.5": {
    id: "cc-by-2.5",
    name: "CC BY 2.5",
    url: "https://creativecommons.org/licenses/by/2.5/",
  },
  "cc-by-4.0": {
    id: "cc-by-4.0",
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
  },
  "cc-by-sa-4.0": {
    id: "cc-by-sa-4.0",
    name: "CC BY-SA 4.0",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  "cc-by-sa-3.0-fr": {
    id: "cc-by-sa-3.0-fr",
    name: "CC BY-SA 3.0 fr",
    url: "https://creativecommons.org/licenses/by-sa/3.0/fr/",
  },
};

/**
 * Licences we can host. NonCommercial is out (the site may carry ads), and
 * NoDerivatives is out because decimation is a derivative work.
 */
export const REUSABLE_LICENCES: ModelLicenceId[] = [
  "cc0-1.0",
  "public-domain",
  "cc-by-2.5",
  "cc-by-4.0",
  "cc-by-sa-4.0",
  "cc-by-sa-3.0-fr",
];
