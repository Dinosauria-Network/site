import { describe, it, expect } from "vitest";
import {
  AGE_MARKER_STYLES,
  FALLBACK_MARKER_STYLE,
  buildAgeGroups,
  buildFossilTimeScale,
  countryCode,
  formatMa,
  locationAgeMa,
  markerShapePath,
  markerStyleForLocation,
  stageNamesForLocations,
  summarizeCountryTotals,
  summarizeRegionBars,
} from "../lib/genus-fossil";
import type { FossilLocation } from "../lib/genus-data";

function loc(partial: Partial<FossilLocation>): FossilLocation {
  return { lat: 0, lng: 0, country: "USA", ...partial };
}

describe("locationAgeMa", () => {
  it("rounds the range midpoint to one decimal", () => {
    expect(locationAgeMa({ minMa: 66.0, maxMa: 68.0 })).toBe(67);
    expect(locationAgeMa({ minMa: 66.7, maxMa: 71.5 })).toBe(69.1);
  });

  it("uses a single bound when one side is missing", () => {
    expect(locationAgeMa({ minMa: 83.6 })).toBe(83.6);
    expect(locationAgeMa({ maxMa: 66 })).toBe(66);
  });

  it("returns undefined without finite bounds", () => {
    expect(locationAgeMa({})).toBeUndefined();
    expect(locationAgeMa({ minMa: Number.NaN, maxMa: 70 })).toBeUndefined();
  });
});

describe("formatMa", () => {
  it("drops the decimal on whole numbers and keeps one otherwise", () => {
    expect(formatMa(66)).toBe("66");
    expect(formatMa(69.1)).toBe("69.1");
  });
});

describe("buildAgeGroups", () => {
  it("groups by rounded midpoint, oldest first, summing counts and localities", () => {
    const groups = buildAgeGroups([
      loc({ minMa: 68.0, maxMa: 70.0, count: 3 }),
      loc({ minMa: 68.8, maxMa: 69.2, count: 2 }),
      loc({ minMa: 66.0, maxMa: 66.0, count: 7 }),
      loc({ minMa: 77.5, maxMa: 78.3, count: 1 }),
    ]);
    expect(groups.map((g) => [g.ma, g.count, g.localities])).toEqual([
      [77.9, 1, 1],
      [69, 5, 2],
      [66, 7, 1],
    ]);
    expect(groups[0]).toMatchObject(AGE_MARKER_STYLES[0]);
    expect(groups[1]).toMatchObject(AGE_MARKER_STYLES[1]);
    expect(groups[2]).toMatchObject(AGE_MARKER_STYLES[2]);
    expect(groups[1].label).toBe("69 Ma");
    expect(groups[0].stage).toBe("Campanian");
    expect(groups[2].stage).toBe("Maastrichtian");
  });

  it("skips locations without an age and wraps styles on long lists", () => {
    const many = Array.from({ length: AGE_MARKER_STYLES.length + 1 }, (_, i) =>
      loc({ minMa: 60 + i, maxMa: 60 + i, count: 1 }),
    );
    const groups = buildAgeGroups([...many, loc({ count: 4 })]);
    expect(groups).toHaveLength(AGE_MARKER_STYLES.length + 1);
    expect(groups[0].color).toBe(AGE_MARKER_STYLES[0].color);
    expect(groups[groups.length - 1]).toMatchObject(AGE_MARKER_STYLES[0]);
  });
});

describe("markerStyleForLocation", () => {
  it("matches the group style for the location's rounded age", () => {
    const locations = [
      loc({ minMa: 66, maxMa: 70, count: 2 }),
      loc({ minMa: 72, maxMa: 74, count: 5 }),
    ];
    const groups = buildAgeGroups(locations);
    expect(markerStyleForLocation(locations[0], groups)).toEqual({
      shape: groups[1].shape,
      color: groups[1].color,
    });
  });

  it("falls back when the location has no age or no matching group", () => {
    expect(markerStyleForLocation({}, [])).toBe(FALLBACK_MARKER_STYLE);
    expect(markerStyleForLocation({ minMa: 150, maxMa: 150 }, [])).toBe(
      FALLBACK_MARKER_STYLE,
    );
  });
});

describe("markerShapePath", () => {
  it("returns a distinct closed SVG path for each shape", () => {
    const paths = new Set([
      markerShapePath("diamond"),
      markerShapePath("square"),
      markerShapePath("circle"),
    ]);
    expect(paths.size).toBe(3);
    for (const d of paths) expect(d.endsWith("Z")).toBe(true);
  });
});

describe("buildFossilTimeScale", () => {
  it("spans the stages containing records with boundary ticks and groups", () => {
    const scale = buildFossilTimeScale([
      loc({ minMa: 68.0, maxMa: 70.0, count: 1 }),
      loc({ minMa: 77.5, maxMa: 78.3, count: 4 }),
      loc({ minMa: 66.0, maxMa: 66.0, count: 12 }),
    ]);
    expect(scale).not.toBeNull();
    expect(scale!.start).toBe(83.6);
    expect(scale!.end).toBe(66);
    expect(scale!.bands.map((b) => b.name)).toEqual(["Campanian", "Maastrichtian"]);
    expect(scale!.ticks.map((t) => t.ma)).toEqual([83.6, 72.2, 66]);
    expect(scale!.ticks[0].anchor).toBe("start");
    expect(scale!.ticks[1].anchor).toBe("middle");
    expect(scale!.ticks[2].anchor).toBe("end");
    expect(scale!.groups).toHaveLength(3);
  });

  it("returns null when no location carries time information", () => {
    expect(buildFossilTimeScale([loc({ count: 1 })])).toBeNull();
    expect(buildFossilTimeScale([])).toBeNull();
  });
});

describe("countryCode", () => {
  it("maps known country names and passes through two-letter codes", () => {
    expect(countryCode("United States")).toBe("US");
    expect(countryCode("South Africa")).toBe("ZA");
    expect(countryCode("fr")).toBe("FR");
  });

  it("has a safe fallback for empty or unknown input", () => {
    expect(countryCode()).toBe("");
    expect(countryCode("  ")).toBe("");
    expect(countryCode("Brazilia")).toBe("BR");
  });
});

describe("summarizeRegionBars", () => {
  it("uses the state name, falls back to country, ranks and caps", () => {
    const bars = summarizeRegionBars(
      [
        loc({ country: "USA", state: "North Dakota", count: 23 }),
        loc({ country: "USA", state: "Montana", count: 17 }),
        loc({ country: "USA", state: "North Dakota", count: 2 }),
        loc({ country: "France", count: 4 }),
      ],
      2,
    );
    expect(bars.rows).toEqual([
      { name: "North Dakota", country: "USA", code: "US", count: 25 },
      { name: "Montana", country: "USA", code: "US", count: 17 },
    ]);
    expect(bars.hidden).toBe(1);
    expect(bars.max).toBe(25);
    expect(bars.totalOccurrences).toBe(46);
  });

  it("handles empty locations", () => {
    const bars = summarizeRegionBars([]);
    expect(bars).toEqual({ rows: [], hidden: 0, max: 0, totalOccurrences: 0 });
  });
});

describe("summarizeCountryTotals", () => {
  it("ranks countries by occurrence count and includes codes", () => {
    const totals = summarizeCountryTotals([
      loc({ country: "USA", count: 10 }),
      loc({ country: "Canada", count: 4 }),
      loc({ country: "USA", count: 2 }),
      loc({ country: undefined, count: 5 }),
    ]);
    expect(totals).toEqual([
      { country: "USA", code: "US", count: 12 },
      { country: "Canada", code: "CA", count: 4 },
    ]);
  });
});

describe("stageNamesForLocations", () => {
  it("lists unique stages oldest to youngest", () => {
    expect(
      stageNamesForLocations([
        loc({ minMa: 66, maxMa: 67 }),
        loc({ minMa: 77, maxMa: 79 }),
        loc({ minMa: 69, maxMa: 71 }),
      ]),
    ).toEqual(["Campanian", "Maastrichtian"]);
  });
});
