import fs from "node:fs";
import path from "node:path";
import { isNewsStorageUrl } from "@/lib/storage-url";

export { isNewsStorageUrl } from "@/lib/storage-url";

const PUBLIC_ROOT = path.join(process.cwd(), "public");
const NEWS_DIR = path.join(PUBLIC_ROOT, "images", "news");

/**
 * ok         = local file confirmed on disk
 * missing    = local reference we can prove is dead (or a remote URL we refuse)
 * unverified = cannot be proven dead from here (own Storage URL, or `public/`
 *              isn't readable from this runtime) — let the browser decide
 * none       = no image was ever set
 */
export type StoryImageStatus = "ok" | "missing" | "unverified" | "none";

export interface StoryImage {
  /** Candidate path for <img src>, or null when nothing should be rendered. */
  src: string | null;
  /** The raw `body.image` value, kept so the UI can explain a dead reference. */
  referenced: string | null;
  status: StoryImageStatus;
}

/**
 * Resolve a story's image for the admin UI.
 *
 * The public site renders whatever `editorial_stories.body.image` holds, so the
 * admin reads that same field — not `media_assets`, which is only the asset
 * ledger and can disagree with what a reader actually sees. Previewable forms
 * are local `/images/...` paths and our own news-images Storage public URLs
 * (arbitrary remote publisher URLs aren't licensed for reuse), and a dangling
 * reference would otherwise paint a broken square in the articles table, so
 * local files are checked on disk when the filesystem allows it. Storage
 * objects can't be probed synchronously here — they come back "unverified"
 * with the URL as src and the browser's onError decides if one is dead.
 */
export function readStoryImage(body: unknown): StoryImage {
  const raw = (body as { image?: unknown } | null | undefined)?.image;
  const referenced = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;

  if (!referenced) return { src: null, referenced: null, status: "none" };
  if (isNewsStorageUrl(referenced)) return { src: referenced, referenced, status: "unverified" };
  if (!referenced.startsWith("/images/")) return { src: null, referenced, status: "missing" };

  const abs = path.join(PUBLIC_ROOT, referenced.replace(/^\/+/, ""));
  // Refuse anything that escapes public/ after normalisation.
  if (!abs.startsWith(PUBLIC_ROOT + path.sep)) return { src: null, referenced, status: "missing" };

  // On a runtime without `public/` on disk (e.g. a serverless bundle) we cannot
  // judge existence; hand the path to the browser and let its 404 handler decide.
  if (!fs.existsSync(NEWS_DIR)) return { src: referenced, referenced, status: "unverified" };

  return fs.existsSync(abs)
    ? { src: referenced, referenced, status: "ok" }
    : { src: null, referenced, status: "missing" };
}
