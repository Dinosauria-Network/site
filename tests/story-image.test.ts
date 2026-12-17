import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import { readStoryImage, isNewsStorageUrl } from "../lib/admin/story-image";
import { storyImageVariantUrl } from "../lib/storage-url";
import { getStoryImageVariants } from "../lib/story-image-variants";

// A file that is guaranteed to exist in the repo's public/ tree.
const EXISTING = "/images/news/cortical-bone-geometry-and-static-gravitational-loads-in-neosauropod-d.jpg";
const SUPABASE_BASE = "https://qoyithrvgulzdovzqlbg.supabase.co";
const STORAGE_URL = `${SUPABASE_BASE}/storage/v1/object/public/news-images/the-tetori-group-x.png`;

describe("lib/admin/story-image", () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origPlainUrl = process.env.SUPABASE_URL;
  beforeEach(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_BASE; });
  afterEach(() => {
    if (origUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;
    if (origPlainUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origPlainUrl;
  });

  it("returns none when body.image is absent", () => {
    expect(readStoryImage(null)).toEqual({ src: null, referenced: null, status: "none" });
    expect(readStoryImage({})).toEqual({ src: null, referenced: null, status: "none" });
    expect(readStoryImage({ image: "   " })).toEqual({ src: null, referenced: null, status: "none" });
  });

  it("accepts a local path whose file exists", () => {
    const r = readStoryImage({ image: EXISTING });
    expect(r.status).toBe("ok");
    expect(r.src).toBe(EXISTING);
    expect(r.referenced).toBe(EXISTING);
  });

  it("flags a local path with no file on disk as missing", () => {
    const r = readStoryImage({ image: "/images/news/definitely-not-a-real-file-xyz.png" });
    expect(r.status).toBe("missing");
    expect(r.src).toBeNull();
    expect(r.referenced).toBe("/images/news/definitely-not-a-real-file-xyz.png");
  });

  it("never previews remote publisher URLs", () => {
    const r = readStoryImage({ image: "https://media.springernature.com/m685/foo.png" });
    expect(r.status).toBe("missing");
    expect(r.src).toBeNull();
    expect(r.referenced).toBe("https://media.springernature.com/m685/foo.png");
  });

  it("previews our own news-images Storage URLs as unverified (browser decides)", () => {
    const r = readStoryImage({ image: STORAGE_URL });
    expect(r.status).toBe("unverified");
    expect(r.src).toBe(STORAGE_URL);
    expect(r.referenced).toBe(STORAGE_URL);
    expect(isNewsStorageUrl(`${STORAGE_URL.replace(".png", "-1024.jpg")}`)).toBe(true);
  });

  it("refuses Storage URLs for other buckets, other projects, or nested/traversal names", () => {
    const bad = [
      `${SUPABASE_BASE}/storage/v1/object/public/other-bucket/x.png`,
      "https://otherproject.supabase.co/storage/v1/object/public/news-images/x.png",
      `${SUPABASE_BASE}/storage/v1/object/public/news-images/sub/dir.png`,
      `${SUPABASE_BASE}/storage/v1/object/public/news-images/../secret.png`,
      `${SUPABASE_BASE}/storage/v1/object/public/news-images/x.png?token=abc`,
      `${SUPABASE_BASE}/storage/v1/object/public/news-images/`,
    ];
    for (const image of bad) {
      expect(isNewsStorageUrl(image), image).toBe(false);
      expect(readStoryImage({ image }).status).toBe("missing");
    }
  });

  it("accepts supabase.co news-images URLs when no Supabase env URL is configured", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    expect(isNewsStorageUrl(STORAGE_URL)).toBe(true);
    expect(isNewsStorageUrl("https://media.springernature.com/m685/foo.png")).toBe(false);
  });

  it("refuses paths that escape public/", () => {
    const escaped = "/images/../../etc/passwd";
    const r = readStoryImage({ image: escaped });
    expect(r.src).toBeNull();
    expect(r.status).toBe("missing");
    // Sanity: the resolver never hands back a path outside public/.
    expect(r.src ?? "").not.toContain(path.sep + "..");
  });
});

describe("storyImageVariantUrl", () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origPlainUrl = process.env.SUPABASE_URL;
  beforeEach(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_BASE; });
  afterEach(() => {
    if (origUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;
    if (origPlainUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origPlainUrl;
  });

  it("derives Storage derivatives from the stem, stripping any base extension", () => {
    const base = `${SUPABASE_BASE}/storage/v1/object/public/news-images/my-story.jpg`;
    expect(storyImageVariantUrl(base, 1024, "avif"))
      .toBe(`${SUPABASE_BASE}/storage/v1/object/public/news-images/my-story-1024.avif`);
    expect(storyImageVariantUrl(base, 640, "webp"))
      .toBe(`${SUPABASE_BASE}/storage/v1/object/public/news-images/my-story-640.webp`);
    expect(storyImageVariantUrl(base, 480, "jpg"))
      .toBe(`${SUPABASE_BASE}/storage/v1/object/public/news-images/my-story-480.jpg`);
    // Legacy bases keep their source extension; derivatives still key off the stem.
    const legacy = `${SUPABASE_BASE}/storage/v1/object/public/news-images/my-story.png`;
    expect(storyImageVariantUrl(legacy, 1024, "jpg"))
      .toBe(`${SUPABASE_BASE}/storage/v1/object/public/news-images/my-story-1024.jpg`);
  });

  it("derives local derivatives under /images/news/", () => {
    expect(storyImageVariantUrl("/images/news/my-story.jpg", 1024, "webp"))
      .toBe("/images/news/my-story-1024.webp");
    expect(storyImageVariantUrl("/images/news/my-story.png", 640, "avif"))
      .toBe("/images/news/my-story-640.avif");
    // Bare filenames (legacy JSON fallback) map to the same local form.
    expect(storyImageVariantUrl("my-story.jpg", 480, "jpg"))
      .toBe("/images/news/my-story-480.jpg");
  });
});

describe("getStoryImageVariants", () => {
  it("returns all existing avif/webp/jpg widths for a fully derived image", () => {
    const image = "/images/news/early-evolution-of-dinosaur-traits-elucidated-by-a-near-complete-dinos.png";
    const variants = getStoryImageVariants(image);
    expect(variants).toHaveLength(9);
    expect(variants.map((v) => `${v.format}-${v.width}`)).toEqual([
      "avif-1024", "avif-640", "avif-480",
      "webp-1024", "webp-640", "webp-480",
      "jpg-1024", "jpg-640", "jpg-480",
    ]);
    expect(variants[0].url).toBe(storyImageVariantUrl(image, 1024, "avif"));
  });

  it("returns only the JPEG widths for a legacy image with no avif/webp files", () => {
    const image = "/images/news/getting-to-grips-with-the-shunosaurus-tail-club.jpg";
    const variants = getStoryImageVariants(image);
    expect(variants.map((v) => `${v.format}-${v.width}`)).toEqual([
      "jpg-1024", "jpg-640", "jpg-480",
    ]);
  });

  it("returns no variants for Storage URLs or missing local files", () => {
    expect(getStoryImageVariants(STORAGE_URL)).toEqual([]);
    expect(getStoryImageVariants("/images/news/definitely-not-real.png")).toEqual([]);
    expect(getStoryImageVariants("https://media.springernature.com/m685/foo.png")).toEqual([]);
    expect(getStoryImageVariants("/images/../../etc/passwd")).toEqual([]);
  });
});
