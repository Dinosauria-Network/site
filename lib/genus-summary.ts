import type { FossilLocation, Genus } from "@/lib/genus-data";
import { getGenusPeriodLabel } from "@/lib/genus-data";
import {
  describeGenusGroup,
  getClassification,
  getImmediateParent,
} from "@/lib/genus-taxonomy";
import {
  countryCode,
  formatMa,
  stageNamesForLocations,
  summarizeRegionBars,
} from "@/lib/genus-fossil";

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

/** Countries named with a definite article in running prose. */
const COUNTRY_ARTICLES = new Set([
  "United States",
  "UK",
  "Netherlands",
  "Philippines",
  "United Arab Emirates",
]);

/** "United States" → "the United States" for prose (JSON/UI labels stay bare). */
export function countryProseName(country: string): string {
  return COUNTRY_ARTICLES.has(country) ? `the ${country}` : country;
}

/** Join country names for prose, e.g. "the United States, Canada and Mexico". */
export function formatCountryList(countries: string[]): string {
  const items = countries.filter(Boolean).map(countryProseName);
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Countries represented in the fossil bubbles, ranked by occurrence count. */
export function summarizeCountries(
  locations: FossilLocation[],
): { country: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const loc of locations) {
    const country = loc.country?.trim();
    if (!country) continue;
    counts.set(country, (counts.get(country) ?? 0) + (loc.count ?? 1));
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([country, count]) => ({ country, code: countryCode(country), count }));
}

/** Compact numeric age span, e.g. "78–69 Ma" / "69 Ma"; empty when unknown. */
export function formatAgeSpanMa(locations: FossilLocation[]): string {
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
  return loS === hiS ? `${loS} Ma` : `${hiS}–${loS} Ma`;
}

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

/** Ages in running prose round to whole millions at 10 Ma and above. */
function formatProseMa(ma: number): string {
  return ma >= 10 ? String(Math.round(ma)) : formatMa(ma);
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
  const loS = formatProseMa(lo);
  const hiS = formatProseMa(hi);
  return loS === hiS
    ? `around ${loS} million years ago`
    : `roughly ${hiS}–${loS} million years ago`;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Individual sentences of the genus intro, assembled without a hand-written body. */
export function buildGenusIntroSentences(genus: Genus): string[] {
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

  return sentences;
}

/** Two-to-three sentence factual intro for a genus page (no hand-written copy exists). */
export function buildGenusIntro(genus: Genus): string {
  return buildGenusIntroSentences(genus).join(" ");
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

export interface FieldGuideFact {
  label: string;
  value: string;
}

export interface FieldGuideNote {
  title: string;
  body: string;
}

export interface FieldGuide {
  heading: string;
  lead: string;
  body: string;
  facts: FieldGuideFact[];
  notes: FieldGuideNote[];
}

/**
 * Field-guide block copy, composed only from facts the dataset holds.
 *
 * The Figma layout has an editorial common-name headline, ecology paragraphs
 * and a fact strip with diet/length. This dataset carries none of those, so
 * the heading is derived from the clade classifier, the lead/body from
 * `buildGenusIntro`, the facts from the mapped occurrences, and the notes
 * from the classification and fossil record. Nothing is invented.
 */
export function buildFieldGuide(genus: Genus): FieldGuide {
  const name = genus.post_title;
  const locations = genus.meta?.fossilLocations ?? [];
  const group = describeGenusGroup(genus) ?? "dinosaur";

  const sentences = buildGenusIntroSentences(genus);
  const lead = sentences[0] ?? "";
  const body = sentences.slice(1).join(" ");

  const classification = getClassification(genus);
  const parent = getImmediateParent(classification);
  const notes: FieldGuideNote[] = [];

  if (classification) {
    const source = classification.source?.trim();
    notes.push({
      title: "Classification",
      body: `${name} is a ${group}${parent ? ` within ${parent.name}` : ""}.${
        source ? ` Classification follows ${source}.` : ""
      }`,
    });
  }

  if (locations.length > 0) {
    const stages = stageNamesForLocations(locations);
    const ageRange = formatAgeRange(locations);
    if (stages.length > 0 || ageRange) {
      const stageList =
        stages.length <= 1
          ? stages[0]
          : `${stages.slice(0, -1).join(", ")} and ${stages[stages.length - 1]}`;
      const subject = stageList
        ? `the ${stageList} ${stages.length === 1 ? "stage" : "stages"}`
        : "the mapped age";
      notes.push({
        title: "Geologic age",
        body: `Mapped localities date to ${subject}${ageRange ? `, ${ageRange}` : ""}.`,
      });
    }

    const bars = summarizeRegionBars(locations, 1);
    const top = bars.rows[0];
    const total = bars.totalOccurrences;
    const topText = top
      ? `, led by ${[top.name, top.country].filter(Boolean).join(", ")} (${top.count})`
      : "";
    notes.push({
      title: "Fossil record",
      body: `The Paleobiology Database records ${total.toLocaleString("en-US")} ${
        total === 1 ? "occurrence" : "occurrences"
      } across ${locations.length} mapped ${locations.length === 1 ? "locality" : "localities"}${topText}.`,
    });
  }

  const facts: FieldGuideFact[] = [];
  if (locations.length > 0) {
    const ageSpan = formatAgeSpanMa(locations);
    if (ageSpan) facts.push({ label: "Age range", value: ageSpan });
    const total = locations.reduce((sum, loc) => sum + (loc.count ?? 1), 0);
    facts.push({ label: "Occurrences", value: total.toLocaleString("en-US") });
    const countries = summarizeCountries(locations);
    if (countries.length > 0) {
      const shown = countries.slice(0, 2).map((c) => c.country);
      const extra = countries.length - shown.length;
      facts.push({
        label: "Fossil range",
        value: `${shown.join(", ")}${extra > 0 ? ` +${extra}` : ""}`,
      });
    }
  }

  return {
    heading: `The ${group}`,
    lead,
    body,
    facts,
    notes,
  };
}
