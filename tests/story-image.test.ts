import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import { readStoryImage, isNewsStorageUrl } from "../lib/admin/story-image";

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
