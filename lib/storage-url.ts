/**
 * Recognition of our own Supabase Storage public URLs.
 *
 * attachStoryImage (lib/admin/images.ts) uploads admin-attached story images
 * to the `news-images` bucket and stores the public URL in body.image, while
 * the CLI pipeline stores local `/images/news/<file>` paths. Consumers that
 * need to tell the two forms apart (admin preview, ArticleCard, publish
 * gates) share this check. Arbitrary remote URLs (publisher og:images etc.)
 * are deliberately NOT accepted — only our bucket, with a single-segment
 * object name (`<slug>.jpg` base and `<slug>-<width>.<fmt>` derivatives;
 * fmt ∈ jpg|webp|avif).
 * When no Supabase URL env is configured (tests), any supabase.co/in host
 * with the same bucket path is accepted.
 */

/** Must match BUCKET in lib/admin/images.ts (the "use server" module). */
const NEWS_BUCKET = "news-images";

export function isNewsStorageUrl(image: string): boolean {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const remainderOk = (rem: string) =>
    rem.length > 0 && !rem.includes("/") && !rem.includes("\\") && !rem.includes("..") && !/[?#]/.test(rem);
  if (base) {
    const prefix = `${base}/storage/v1/object/public/${NEWS_BUCKET}/`;
    return image.startsWith(prefix) && remainderOk(image.slice(prefix.length));
  }
  const m = new RegExp(`^https://[a-z0-9-]+\\.supabase\\.(?:co|in)/storage/v1/object/public/${NEWS_BUCKET}/([^/?#\\\\]+)$`).exec(image);
  return Boolean(m && remainderOk(m[1]));
}

/** Derivative formats generated alongside every story image. */
export type StoryImageFormat = "avif" | "webp" | "jpg";

/**
 * URL of a width/format derivative of a story image, by naming convention:
 * `<stem>-<width>.<fmt>` next to the base, for both Storage URLs and local
 * `/images/news/` paths. Derivatives are best-effort at generation time and
 * `<picture>` does NOT fall through on a 404, so only render URLs that are
 * known to exist — use getStoryImageVariants() (lib/story-image-variants.ts)
 * before emitting <source> tags.
 *
 * Local images: any `/images/news/<file>` path (or bare filename) maps to
 * `/images/news/<stem>-<width>.<fmt>`, mirroring ArticleCard's historic
 * derivation.
 */
export function storyImageVariantUrl(image: string, width: number, format: StoryImageFormat): string {
  if (isNewsStorageUrl(image)) {
    const stem = image.replace(/\.[^.]+$/, "");
    return `${stem}-${width}.${format}`;
  }
  const filename = image.split("/").pop() ?? image;
  const stem = filename.replace(/\.[^.]+$/, "");
  return `/images/news/${stem}-${width}.${format}`;
}
