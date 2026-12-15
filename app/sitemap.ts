import { MetadataRoute } from "next";
import { getAllGenera, getAllPosts } from "@/lib/genus-data";
import { countGeneraByClade } from "@/lib/genus-taxonomy";
import type { NewsPost } from "@/lib/genus-data";
import { getPublishedStories } from "@/lib/db/stories";
import { TOPICS } from "@/lib/topics";
import { SITE_URL } from "@/lib/site";

// Revalidate hourly so newly published pipeline stories enter the sitemap
// promptly. Genus/static/topic entries carry no lastModified — we have no
// trustworthy modification date for them, and a fake "today" on every
// regeneration teaches crawlers to ignore the field entirely. News entries
// use their real publication date.
export const revalidate = 3600;

function absoluteImage(image?: string): string | undefined {
  if (!image) return undefined;
  if (/^https?:\/\//.test(image)) return image;
  return image.startsWith("/") ? `${SITE_URL}${image}` : `${SITE_URL}/${image}`;
}

function newsEntry(post: NewsPost): MetadataRoute.Sitemap[number] {
  const date = post.date ? new Date(post.date) : null;
  const image = absoluteImage(post.image);
  return {
    url: `${SITE_URL}/news/${post.id}`,
    ...(date && !Number.isNaN(date.getTime()) ? { lastModified: date } : {}),
    ...(image ? { images: [image] } : {}),
    changeFrequency: "monthly",
    priority: 0.7,
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = SITE_URL;
  const genera = getAllGenera();

  // All published DB stories (getPublishedStories falls back to legacy JSON
  // when the DB is unreachable), merged with any legacy-only posts and
  // deduped by id — DB rows win on collision, since pipeline sourcePostIds
  // shadow retired JSON ids.
  const seen = new Set<string>();
  const news: MetadataRoute.Sitemap = [];
  for (const post of [...(await getPublishedStories()), ...getAllPosts()]) {
    const key = String(post.id);
    if (seen.has(key)) continue;
    seen.add(key);
    news.push(newsEntry(post));
  }

  const urls: MetadataRoute.Sitemap = [
    { url: base, priority: 1 },
    { url: `${base}/about`, priority: 0.5 },
    { url: `${base}/genera`, priority: 0.8 },
    { url: `${base}/topics`, priority: 0.8 },
    { url: `${base}/news`, changeFrequency: "daily", priority: 0.9 },
    { url: `${base}/phylogeny`, priority: 0.6 },
    { url: `${base}/mesozoic`, priority: 0.6 },
    { url: `${base}/models`, priority: 0.6 },
    { url: `${base}/how-many-dinosaurs-are-there`, priority: 0.5 },
  ];
  for (const g of genera) {
    urls.push({ url: `${base}/genus/${g.post_name}`, priority: 0.6 });
  }
  // Clade browse pages (`/genera?clade=…`) are real landing pages with their
  // own title/description/canonical, so list the curated majors only — the
  // per-genus chains mention dozens of unhelpful intermediate nodes.
  for (const { name } of countGeneraByClade(genera)) {
    urls.push({ url: `${base}/genera?clade=${encodeURIComponent(name)}`, priority: 0.5 });
  }
  for (const t of TOPICS) {
    urls.push({ url: `${base}/topics/${t.slug}`, priority: 0.7 });
  }
  urls.push(...news);
  return urls;
}
