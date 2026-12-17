import type { FossilLocation, Genus } from "@/lib/genus-data";
import { getGenusPeriodLabel } from "@/lib/genus-data";
import { describeGenusGroup } from "@/lib/genus-taxonomy";

/**
 * Data-generated genus summaries.
 *
 * Genus pages have no hand-written body text (post_content is empty for all
 * 1,550 genera), so the visible intro and meta description are composed from
 * the facts the dataset actually holds: authority, dominant period/epoch,
 * the age range spanned by PBDB occurrences, and the regions those
 * occurrences come from. Every field used here is present in
 * `_data/genus-data.json` today — nothing is invented (in particular
 * `post_date` is a WordPress import date, never used as a description year).
 */

const MAX_REGION_ITEMS = 12;

/** Group map bubbles into "State, Country" lines for the readable list. */
export function summarizeRegions(
  locations: FossilLocation[],
  maxItems: number = MAX_REGION_ITEMS,
): { shown: [string, number][]; hiddenRegions: number; totalOccurrences: number } {
  const counts = new Map<string, number>();
  for (const loc of locations) {
    const region = [loc.state, loc.country].filter(Boolean).join(", ");
    if (!region) continue;
    counts.set(region, (counts.get(region) ?? 0) + (loc.count ?? 1));
  }
  const ranked = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  return {
    shown: ranked.slice(0, maxItems),
    hiddenRegions: Math.max(0, ranked.length - maxItems),
    totalOccurrences: locations.reduce((n, loc) => n + (loc.count ?? 1), 0),
  };
}

function formatMa(ma: number): string {
  return ma >= 10 ? String(Math.round(ma)) : String(Math.round(ma * 10) / 10);
}

/** "roughly 150–144 million years ago" / "around 66 million years ago" / "" */
export function formatAgeRange(locations: FossilLocation[]): string {
  let lo = Infinity;
  let hi = -Infinity;
  for (const loc of locations) {
    const a = loc.minMa ?? loc.maxMa;
    const b = loc.maxMa ?? loc.minMa;
    if (a === undefined || b === undefined) continue;
    lo = Math.min(lo, a, b);
    hi = Math.max(hi, a, b);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return "";
  const loS = formatMa(lo);
  const hiS = formatMa(hi);
  return loS === hiS
    ? `around ${loS} million years ago`
    : `roughly ${hiS}–${loS} million years ago`;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Two-to-three sentence factual intro for a genus page (no hand-written copy exists). */
export function buildGenusIntro(genus: Genus): string {
  const name = genus.post_title;
  const author = genus.author?.trim();
  const period =
    getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ");
  const locations = genus.meta?.fossilLocations ?? [];
  const age = formatAgeRange(locations);

  const group = describeGenusGroup(genus);
  const lead = `${name}${author ? `, described by ${author},` : ""} was ${
    group ? `a genus of ${group}` : "a dinosaur genus"
  }${period ? ` from the ${period}` : ""}${age ? `, ${age}` : ""}.`;

  const sentences = [lead];

  if (locations.length > 0) {
    const top = summarizeRegions(locations, 3);
    const distinctRegions = top.shown.length + top.hiddenRegions;
    if (top.shown.length > 0) {
      sentences.push(
        `Its fossils have mainly been found in ${joinList(
          top.shown.map(([region]) => region),
        )}${distinctRegions > 3 ? ", among other regions" : ""}.`,
      );
    }
    if (top.totalOccurrences >= 5) {
      sentences.push(
        `The map below plots ${top.totalOccurrences.toLocaleString("en-US")} recorded fossil occurrences.`,
      );
    }
  }

  return sentences.join(" ");
}

/**
 * Overview paragraph shown on the genus page body.
 *
 * Kept deliberately free of facts printed elsewhere on the page: the hero
 * carries the authority and period, and the distribution section lists
 * occurrences and top regions. This adds only the clade ("dinosaur genus",
 * "pterosaur") and the age range derived from the fossil localities.
 */
export function buildGenusOverview(genus: Genus): string {
  const name = genus.post_title;
  const locations = genus.meta?.fossilLocations ?? [];
  const age = formatAgeRange(locations);
  const group = describeGenusGroup(genus);

  const subject = group
    ? `${/^[aeiou]/i.test(group) ? "an" : "a"} ${group}`
    : "a dinosaur genus";
  return `${name} was ${subject}${age ? `, ${age}` : ""}.`;
}

/** Meta description: the intro truncated to a complete-word 160 characters. */
export function buildGenusMetaDescription(genus: Genus): string {
  const intro = buildGenusIntro(genus);
  if (intro.length <= 160) return intro;
  const cut = intro.slice(0, 159);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
