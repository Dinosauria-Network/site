import { describe, it, expect } from "vitest";
import type { FossilModel } from "../lib/fossil-models";
import { getAllModels } from "../lib/fossil-models";
import {
  captionLabel,
  creditAuthor,
  featuredModel,
  featuredModelIndex,
  modelTechnicalLine,
  plateNumber,
  shortSpecimen,
} from "../lib/genus-cabinet";
import { getGenusHistory } from "../lib/genus-history";

function model(partial: Partial<FossilModel>): FossilModel {
  return {
    id: "m",
    label: "Skull (cast)",
    element: "skull",
    specimen: "MHNG GEPI V2246 (skull cast)",
    file: "/models/x.glb",
    poster: "/images/models/x.jpg",
    triangles: 149997,
    vertices: 100,
    sizeBytes: 100,
    licence: { id: "cc-by-4.0", name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
    credit: "Rigsters — Wikimedia Commons (CC BY 4.0)",
    source: { name: "Wikimedia Commons", url: "https://commons.wikimedia.org/wiki/File:x" },
    importedAt: "2026-12-11",
    verified: true,
    ...partial,
  };
}

describe("plateNumber", () => {
  it("numbers plates as Roman numerals", () => {
    expect(plateNumber(0)).toBe("Plate I");
    expect(plateNumber(1)).toBe("Plate II");
    expect(plateNumber(2)).toBe("Plate III");
    expect(plateNumber(99)).toBe("Plate 100");
  });
});

describe("featuredModel", () => {
  it("prefers a skull model over a skeleton for the plate", () => {
    const skeleton = model({ id: "sk", label: "Mounted replica skeleton", element: "skeleton" });
    const skull = model({ id: "cu", label: "Skull (cast)", element: "skull" });
    expect(featuredModel([skeleton, skull])).toBe(skull);
    expect(featuredModelIndex([skeleton, skull])).toBe(1);
  });

  it("falls back to the first model when no skull exists", () => {
    const claw = model({ id: "cl", element: "other" });
    const jaw = model({ id: "jw", element: "jaw" });
    expect(featuredModel([claw, jaw])).toBe(claw);
    expect(featuredModelIndex([claw, jaw])).toBe(0);
    expect(featuredModel([])).toBeUndefined();
    expect(featuredModelIndex([])).toBe(-1);
  });
});

describe("captionLabel", () => {
  it("turns simple parenthetical qualifiers into plain words", () => {
    expect(captionLabel("Skull (cast)")).toBe("skull cast");
    expect(captionLabel("Skull (mold)")).toBe("skull mold");
    expect(captionLabel("Skull (replica)")).toBe("skull replica");
  });

  it("keeps complex qualifiers and capitalises CT", () => {
    expect(captionLabel("Skull (CT reconstruction)")).toBe("skull (CT reconstruction)");
    expect(captionLabel("Partial mandible (type specimen)")).toBe(
      "partial mandible (type specimen)",
    );
  });
});

describe("shortSpecimen", () => {
  it("strips a trailing qualifier for the plate catalogue line", () => {
    expect(shortSpecimen("MHNG GEPI V2246 (skull cast)")).toBe("MHNG GEPI V2246");
    expect(shortSpecimen("USNM V8257")).toBe("USNM V8257");
    expect(shortSpecimen("(undocumented)")).toBe("(undocumented)");
  });
});

describe("creditAuthor", () => {
  it("takes the author/credit before the em dash", () => {
    expect(creditAuthor("Rigsters — Wikimedia Commons (CC BY 4.0)")).toBe("Rigsters");
    expect(creditAuthor("Smithsonian Institution — 3D Digitization")).toBe(
      "Smithsonian Institution",
    );
    expect(creditAuthor("Rama")).toBe("Rama");
  });
});

describe("modelTechnicalLine", () => {
  it("combines scan method, photo count from notes, and triangles", () => {
    expect(
      modelTechnicalLine(
        model({
          scanMethod: "photogrammetry",
          triangles: 149998,
          notes: ["Quick photogrammetry capture (single loop of 133 photos)."],
        }),
      ),
    ).toBe("Photogrammetry: 133 photos, 149,998 triangles");
  });

  it("omits missing scan details and includes real length when known", () => {
    expect(
      modelTechnicalLine(
        model({ scanMethod: "ct", triangles: 149865, realLengthMm: 132, notes: [] }),
      ),
    ).toBe("CT, 149,865 triangles, 132 mm long");
    expect(
      modelTechnicalLine(
        model({ scanMethod: "unknown", triangles: 150000, notes: undefined }),
      ),
    ).toBe("150,000 triangles");
  });
});

describe("genus history data", () => {
  it("returns the curated Tyrannosaurus timeline", () => {
    const history = getGenusHistory("tyrannosaurus");
    expect(history?.events.map((e) => e.year)).toEqual(["1902", "1905", "1990"]);
    expect(history?.sourceUrl).toBe("https://en.wikipedia.org/wiki/Tyrannosaurus");
  });

  it("has verified Wikipedia-sourced history for every model genus", () => {
    const slugs = [...new Set(getAllModels().map((row) => row.slug))];
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      const history = getGenusHistory(slug);
      expect(history, slug).toBeDefined();
      expect(history!.events.length, slug).toBeGreaterThanOrEqual(2);
      expect(history!.sourceUrl, slug).toMatch(/^https:\/\/en\.wikipedia\.org\/wiki\//);
      for (const event of history!.events) {
        expect(event.year).toMatch(/\d{4}/);
        expect(event.title.length).toBeGreaterThan(0);
        expect(event.body.length).toBeGreaterThan(0);
      }
    }
  });

  it("returns undefined for unknown slugs", () => {
    expect(getGenusHistory("not-a-genus")).toBeUndefined();
  });
});
