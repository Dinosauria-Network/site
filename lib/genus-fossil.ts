import type { FossilLocation } from "./genus-data";
import { AGES, PERIODS, ageForMa, periodForMa } from "./geologic-time";

/**
 * Shared helpers for the genus-page fossil atlas: marker shapes/colours and
 * the compact stage timeline. All colours used here are existing site brand
 * colours (see app/styles/_colors.scss and the genus tokens in main.css).
 */

export type AgeMarkerShape = "diamond" | "square" | "circle";

export interface AgeMarkerStyle {
  shape: AgeMarkerShape;
  color: string;
}

/**
 * Brand-only marker styles in order of assignment (oldest occurrence age
 * first). The first three mirror the atlas design: a slate diamond, a
 * gold square and an accent circle.
 */
export const AGE_MARKER_STYLES: AgeMarkerStyle[] = [
  { shape: "diamond", color: "#706c65" }, // slate-warm
  { shape: "square", color: "#a17f42" }, // gold-text
  { shape: "circle", color: "#8f3f2a" }, // accent
  { shape: "diamond", color: "#92644d" }, // terracotta
  { shape: "square", color: "#4f362a" }, // shale-iron
  { shape: "circle", color: "#6d492e" }, // raw-umber
  { shape: "diamond", color: "#6b6257" }, // ink-muted
  { shape: "square", color: "#3a322a" }, // ink-soft
  { shape: "circle", color: "#48413a" }, // shale-charcoal
  { shape: "diamond", color: "#807d76" }, // silt-warm
  { shape: "square", color: "#4f362a" }, // shale-iron
  { shape: "circle", color: "#7f7c79" }, // clay-sandy
];

/** Fallback style for a location with no numeric age. */
export const FALLBACK_MARKER_STYLE: AgeMarkerStyle = {
  shape: "circle",
  color: "#6b6257",
};

/** Midpoint age of a bubble's range, rounded to 0.1 Ma (ties the map to the timeline). */
export function locationAgeMa(loc: Pick<FossilLocation, "minMa" | "maxMa">): number | undefined {
  const lo = loc.minMa ?? loc.maxMa;
  const hi = loc.maxMa ?? loc.minMa;
  if (lo === undefined || hi === undefined || !Number.isFinite(lo) || !Number.isFinite(hi)) {
    return undefined;
  }
  return Math.round(((lo + hi) / 2) * 10) / 10;
}

/** "69.1" / "66" — whole numbers drop the decimal, others keep one digit. */
export function formatMa(ma: number): string {
  return Number.isInteger(ma) ? String(ma) : ma.toFixed(1);
}

export interface FossilAgeGroup extends AgeMarkerStyle {
  /** Rounded midpoint age in Ma. */
  ma: number;
  /** Label such as "69.1 Ma". */
  label: string;
  /** Total occurrence count across bubbles at this age. */
  count: number;
  /** Number of bubbles (mapped localities) at this age. */
  localities: number;
  /** Stage name from the shared geologic time scale, when known. */
  stage?: string;
}

/**
 * Group fossil locations by their rounded midpoint age, oldest first, and
 * assign each group a distinct brand-colour/shape marker style.
 */
export function buildAgeGroups(locations: FossilLocation[]): FossilAgeGroup[] {
  const totals = new Map<number, { count: number; localities: number }>();
  for (const loc of locations) {
    const ma = locationAgeMa(loc);
    if (ma === undefined) continue;
    const entry = totals.get(ma) ?? { count: 0, localities: 0 };
    entry.count += loc.count ?? 1;
    entry.localities += 1;
    totals.set(ma, entry);
  }

  return [...totals.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([ma, entry], index) => {
      const style = AGE_MARKER_STYLES[index % AGE_MARKER_STYLES.length];
      return {
        ma,
        label: `${formatMa(ma)} Ma`,
        count: entry.count,
        localities: entry.localities,
        shape: style.shape,
        color: style.color,
        stage: ageForMa(ma)?.name,
      };
    });
}

/** Marker style for a single location, matching its timeline group. */
export function markerStyleForLocation(
  loc: Pick<FossilLocation, "minMa" | "maxMa">,
  groups: FossilAgeGroup[],
): AgeMarkerStyle {
  const ma = locationAgeMa(loc);
  if (ma === undefined) return FALLBACK_MARKER_STYLE;
  const group = groups.find((g) => g.ma === ma);
  if (!group) return FALLBACK_MARKER_STYLE;
  return { shape: group.shape, color: group.color };
}

export interface FossilTimeBand {
  name: string;
  start: number;
  end: number;
}

export interface FossilTimeTick {
  ma: number;
  label: string;
  anchor: "start" | "middle" | "end";
}

export interface FossilTimeScale {
  /** Older bound in Ma (left edge of the timeline). */
  start: number;
  /** Younger bound in Ma (right edge of the timeline). */
  end: number;
  /** Stage bands across the visible window, oldest → youngest. */
  bands: FossilTimeBand[];
  ticks: FossilTimeTick[];
  groups: FossilAgeGroup[];
}

/**
 * Compact stage timeline for a genus' fossil locations.
 *
 * The window runs from the oldest stage that holds a record to the youngest
 * one, showing every stage in between so the bar stays contiguous. Returns
 * null when no location carries enough time information to draw it.
 */
export function buildFossilTimeScale(locations: FossilLocation[]): FossilTimeScale | null {
  const stageNames = new Set<string>();
  for (const loc of locations) {
    const age = ageForMa(locationAgeMa(loc));
    if (age) stageNames.add(age.name);
  }

  let start: number;
  let end: number;

  if (stageNames.size > 0) {
    const present = AGES.filter((a) => stageNames.has(a.name));
    start = Math.max(...present.map((a) => a.start));
    end = Math.min(...present.map((a) => a.end));
  } else {
    const periodNames = new Set<string>();
    for (const loc of locations) {
      const ma = locationAgeMa(loc);
      const period = periodForMa(ma) ?? PERIODS.find((p) => p.name === loc.period);
      if (period) periodNames.add(period.name);
    }
    if (periodNames.size === 0) return null;
    const present = PERIODS.filter((p) => periodNames.has(p.name));
    start = Math.max(...present.map((p) => p.start));
    end = Math.min(...present.map((p) => p.end));
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= end) return null;

  const eps = 1e-6;
  const bands = AGES.filter((a) => a.start <= start + eps && a.end >= end - eps)
    .map((a) => ({ name: a.name, start: a.start, end: a.end }))
    .sort((a, b) => b.start - a.start);
  if (bands.length === 0) return null;

  const boundarySet = new Set<number>([start, end]);
  for (const band of bands) {
    boundarySet.add(band.start);
    boundarySet.add(band.end);
  }
  const boundaries = [...boundarySet]
    .filter((ma) => ma <= start + eps && ma >= end - eps)
    .sort((a, b) => b - a)
    .map((ma) => Math.round(ma * 1000) / 1000);

  const ticks: FossilTimeTick[] = boundaries.map((ma, index) => ({
    ma,
    label: `${formatMa(ma)} Ma`,
    anchor: index === 0 ? "start" : index === boundaries.length - 1 ? "end" : "middle",
  }));

  return {
    start,
    end,
    bands,
    ticks,
    groups: buildAgeGroups(locations),
  };
}

/** SVG path for a normalized marker shape centred on (0,0) with radius 1. */
export function markerShapePath(shape: AgeMarkerShape): string {
  switch (shape) {
    case "diamond":
      return "M0 -1.18 L1.18 0 L0 1.18 L-1.18 0 Z";
    case "square":
      return "M-0.92 -0.92 H0.92 V0.92 H-0.92 Z";
    case "circle":
    default:
      return "M0 -1 A1 1 0 1 1 0 1 A1 1 0 1 1 0 -1 Z";
  }
}

/** ISO-3166 alpha-2 codes for the country names used in PBDB bubbles, with a
 *  safe two-letter fallback for codes the source already supplies. */
const COUNTRY_CODES: Record<string, string> = {
  "United States": "US",
  Canada: "CA",
  China: "CN",
  Mongolia: "MN",
  Argentina: "AR",
  UK: "UK",
  France: "FR",
  Spain: "ES",
  Romania: "RO",
  Portugal: "PT",
  "South Africa": "ZA",
  Germany: "DE",
  Brazil: "BR",
  Niger: "NE",
  Australia: "AU",
  Russia: "RU",
  Morocco: "MA",
  India: "IN",
  Thailand: "TH",
  Uzbekistan: "UZ",
  Mexico: "MX",
  Tanzania: "TZ",
  Algeria: "DZ",
  Zimbabwe: "ZW",
  Pakistan: "PK",
  Lesotho: "LS",
  Japan: "JP",
  Austria: "AT",
  Egypt: "EG",
  Tunisia: "TN",
  Madagascar: "MG",
  Kazakhstan: "KZ",
  Uruguay: "UY",
  Switzerland: "CH",
  Laos: "LA",
  Kyrgyzstan: "KG",
  Belgium: "BE",
  Chile: "CL",
  "South Korea": "KR",
  Hungary: "HU",
  Poland: "PL",
  Greenland: "GL",
  Italy: "IT",
  Colombia: "CO",
  Tajikistan: "TJ",
  Venezuela: "VE",
  Malawi: "MW",
  Sudan: "SD",
  Kenya: "KE",
  Ecuador: "EC",
  Czechia: "CZ",
  Ukraine: "UA",
  Zambia: "ZM",
  Denmark: "DK",
  Netherlands: "NL",
  Namibia: "NA",
};

export function countryCode(country?: string): string {
  const trimmed = country?.trim();
  if (!trimmed) return "";
  const mapped = COUNTRY_CODES[trimmed];
  if (mapped) return mapped;
  if (/^[A-Za-z0-9]{2}$/.test(trimmed)) return trimmed.toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

export interface RegionBar {
  /** State/province when recorded, otherwise the country. */
  name: string;
  country: string;
  code: string;
  count: number;
}

export interface RegionBarSummary {
  rows: RegionBar[];
  /** Bars omitted after the cap, so the UI can note them. */
  hidden: number;
  /** Largest single-region count (for bar scaling). */
  max: number;
  totalOccurrences: number;
}

/**
 * Region breakdown for the atlas sidebar: one bar per state/province
 * ("North Dakota" + US) or country ("France" + FR), ranked by occurrences.
 */
export function summarizeRegionBars(
  locations: FossilLocation[],
  maxItems = 9,
): RegionBarSummary {
  const entries = new Map<string, RegionBar>();
  let totalOccurrences = 0;
  for (const loc of locations) {
    const country = loc.country?.trim() || "";
    const name = loc.state?.trim() || country;
    if (!name) continue;
    const key = `${name}\u0000${country}`;
    const weight = loc.count ?? 1;
    totalOccurrences += weight;
    const existing = entries.get(key);
    if (existing) {
      existing.count += weight;
    } else {
      entries.set(key, {
        name,
        country,
        code: countryCode(country),
        count: weight,
      });
    }
  }
  const ranked = [...entries.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
  const rows = ranked.slice(0, maxItems);
  return {
    rows,
    hidden: Math.max(0, ranked.length - rows.length),
    max: rows[0]?.count ?? 0,
    totalOccurrences,
  };
}

export interface CountryCount {
  country: string;
  code: string;
  count: number;
}

/** Countries represented in the fossil bubbles, ranked by occurrence count. */
export function summarizeCountryTotals(locations: FossilLocation[]): CountryCount[] {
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

/**
 * Plain-language list of the mapped ages: "Campanian and Maastrichtian".
 * Used by the field-guide notes so the copy is derived from the same ages
 * drawn in the fossil atlas.
 */
export function stageNamesForLocations(locations: FossilLocation[]): string[] {
  const names: string[] = [];
  for (const group of buildAgeGroups(locations).slice().sort((a, b) => b.ma - a.ma)) {
    if (group.stage && !names.includes(group.stage)) names.push(group.stage);
  }
  return names;
}
