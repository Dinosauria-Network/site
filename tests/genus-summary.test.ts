import { describe, it, expect } from "vitest";
import {
  buildFieldGuide,
  buildGenusIntro,
  buildGenusIntroSentences,
  buildGenusOverview,
  buildGenusMetaDescription,
  formatAgeRange,
  summarizeRegions,
} from "../lib/genus-summary";
import type { FossilLocation, Genus } from "../lib/genus-data";

function loc(partial: Partial<FossilLocation>): FossilLocation {
  return { lat: 0, lng: 0, country: "USA", ...partial };
}

function genus(partial: Record<string, unknown>): Genus {
  return {
    post_title: "Tyrannosaurus",
    author: "Osborn",
    taxonomy: [{ name: "Late Cretaceous" }],
    meta: {},
    ...partial,
  } as unknown as Genus;
}

describe("summarizeRegions", () => {
  it("groups bubbles by state/country, ranks by count, and totals occurrences", () => {
    const result = summarizeRegions([
      loc({ country: "USA", state: "Montana", count: 3 }),
      loc({ country: "USA", state: "Montana", count: 2 }),
      loc({ country: "Canada", state: "Alberta", count: 4 }),
      loc({ country: "USA", state: "Wyoming" }),
    ]);
    expect(result.shown).toEqual([
      ["Montana, USA", 5],
      ["Alberta, Canada", 4],
      ["Wyoming, USA", 1],
    ]);
    expect(result.hiddenRegions).toBe(0);
    expect(result.totalOccurrences).toBe(10);
  });

  it("caps the shown list and counts hidden regions", () => {
    const many = Array.from({ length: 15 }, (_, i) =>
      loc({ country: "USA", state: `S${i}`, count: 1 }),
    );
    const result = summarizeRegions(many);
    expect(result.shown).toHaveLength(12);
    expect(result.hiddenRegions).toBe(3);
  });
});

describe("formatAgeRange", () => {
  it("formats a span across bubbles", () => {
    expect(
      formatAgeRange([
        loc({ minMa: 66.0, maxMa: 68.0 }),
        loc({ minMa: 67.0, maxMa: 70.4 }),
      ]),
    ).toBe("roughly 70–66 million years ago");
  });

  it("formats a single age", () => {
    expect(formatAgeRange([loc({ minMa: 150.0, maxMa: 150.0 })])).toBe(
      "around 150 million years ago",
    );
  });

  it("returns empty string when no ages are present", () => {
    expect(formatAgeRange([loc({})])).toBe("");
    expect(formatAgeRange([])).toBe("");
  });
});

describe("buildGenusIntro", () => {
  it("composes author, period, age range, top regions and occurrence count", () => {
    const intro = buildGenusIntro(
      genus({
        meta: {
          fossilLocations: [
            loc({ country: "USA", state: "Montana", count: 120, minMa: 66.0, maxMa: 68.0 }),
            loc({ country: "USA", state: "Wyoming", count: 40, minMa: 66.0, maxMa: 68.0 }),
            loc({ country: "Canada", state: "Alberta", count: 10, minMa: 66.5, maxMa: 67.5 }),
          ],
        },
      }),
    );
    expect(intro).toContain(
      "Tyrannosaurus, described by Osborn, was a dinosaur genus from the Late Cretaceous, roughly 68–66 million years ago.",
    );
    expect(intro).toContain(
      "Its fossils have mainly been found in Montana, USA, Wyoming, USA and Alberta, Canada.",
    );
    expect(intro).toContain("plots 170 recorded fossil occurrences.");
  });

  it("notes other regions when more than the top three exist", () => {
    const intro = buildGenusIntro(
      genus({
        meta: {
          fossilLocations: [
            loc({ country: "USA", state: "Montana", count: 5 }),
            loc({ country: "USA", state: "Wyoming", count: 4 }),
            loc({ country: "Canada", state: "Alberta", count: 3 }),
            loc({ country: "USA", state: "Colorado", count: 2 }),
          ],
        },
      }),
    );
    expect(intro).toContain("among other regions.");
  });

  it("falls back to taxonomy and omits age/map sentences without locations", () => {
    const intro = buildGenusIntro(
      genus({
        post_title: "Megalosaurus",
        author: "",
        taxonomy: [{ name: "Middle Jurassic" }],
        meta: {},
      }),
    );
    expect(intro).toBe("Megalosaurus was a dinosaur genus from the Middle Jurassic.");
  });

  it("omits the occurrence sentence below five occurrences", () => {
    const intro = buildGenusIntro(
      genus({
        meta: {
          fossilLocations: [loc({ country: "Mongolia", count: 2, minMa: 72.2, maxMa: 83.6 })],
        },
      }),
    );
    expect(intro).not.toContain("recorded fossil occurrences");
  });
});

describe("buildGenusOverview", () => {
  it("uses the age range and omits facts repeated elsewhere on the page", () => {
    const overview = buildGenusOverview(
      genus({
        meta: {
          fossilLocations: [
            loc({ country: "USA", state: "Montana", count: 120, minMa: 66.0, maxMa: 68.0 }),
            loc({ country: "Canada", state: "Alberta", count: 10, minMa: 66.5, maxMa: 67.5 }),
          ],
        },
      }),
    );
    expect(overview).toBe("Tyrannosaurus was a dinosaur genus, roughly 68–66 million years ago.");
    expect(overview).not.toContain("Osborn");
    expect(overview).not.toContain("Late Cretaceous");
    expect(overview).not.toContain("Montana");
  });

  it("falls back to the clade alone when no age range exists", () => {
    const overview = buildGenusOverview(
      genus({ post_title: "Megalosaurus", taxonomy: [{ name: "Middle Jurassic" }], meta: {} }),
    );
    expect(overview).toBe("Megalosaurus was a dinosaur genus.");
  });

  it("uses 'an' before a vowel-initial animal group", () => {
    const overview = buildGenusOverview(
      genus({
        post_title: "Avipes",
        meta: {
          classification: {
            source: "Paleobiology Database",
            chain: [
              { name: "Reptilia", rank: "class" },
              { name: "Archosauria", rank: "clade" },
              { name: "Archosauriformes", rank: "clade" },
            ],
          },
        },
      }),
    );
    expect(overview).toBe("Avipes was an archosauriform reptile.");
  });
});

describe("buildGenusMetaDescription", () => {
  it("returns the intro unchanged when it fits 160 characters", () => {
    const g = genus({ post_title: "Kuru", author: "Napoli et al.", taxonomy: [{ name: "Late Cretaceous" }], meta: {} });
    const meta = buildGenusMetaDescription(g);
    expect(meta).toBe(buildGenusIntro(g));
    expect(meta.length).toBeLessThanOrEqual(160);
  });

  it("truncates long intros at a complete word within 160 characters", () => {
    const g = genus({
      post_title: "Achelousaurus",
      author: "Horner, Varricchio & Goodwin",
      meta: {
        fossilLocations: [
          loc({ country: "USA", state: "Montana", count: 90, minMa: 74.0, maxMa: 80.0 }),
          loc({ country: "Canada", state: "Alberta", count: 30, minMa: 75.0, maxMa: 79.0 }),
        ],
      },
    });
    const meta = buildGenusMetaDescription(g);
    expect(meta.length).toBeLessThanOrEqual(160);
    expect(meta.endsWith("…")).toBe(true);
    expect(meta).not.toContain("  ");
    // No partial final word: the char before the ellipsis is not a space
    // and the truncated text is a prefix of the full intro.
    expect(buildGenusIntro(g).startsWith(meta.slice(0, -1))).toBe(true);
  });
});

describe("buildGenusIntroSentences", () => {
  it("keeps an 'et al.' author together in the lead sentence", () => {
    const g = genus({
      post_title: "Aquilops",
      author: "Farke et al.",
      taxonomy: [{ name: "Early Cretaceous" }],
      meta: {
        fossilLocations: [loc({ country: "USA", state: "Montana", count: 1, minMa: 105, maxMa: 105 })],
      },
    });
    const sentences = buildGenusIntroSentences(g);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toBe(
      "Aquilops, described by Farke et al., was a dinosaur genus from the Early Cretaceous, around 105 million years ago.",
    );
    expect(sentences[1]).toBe("Its fossils have mainly been found in Montana, USA.");
  });
});

describe("buildFieldGuide", () => {
  it("derives heading, lead, body, facts and notes from the dataset only", () => {
    const g = genus({
      post_title: "Tyrannosaurus",
      author: "Osborn",
      meta: {
        classification: {
          source: "Paleobiology Database",
          chain: [
            { name: "Dinosauria", rank: "clade" },
            { name: "Tyrannosauridae", rank: "family" },
          ],
        },
        fossilLocations: [
          loc({ country: "USA", state: "North Dakota", count: 23, minMa: 66, maxMa: 68 }),
          loc({ country: "USA", state: "Montana", count: 17, minMa: 66, maxMa: 68 }),
          loc({ country: "Canada", state: "Alberta", count: 4, minMa: 66, maxMa: 68 }),
          loc({ country: "Mexico", state: "Sonora", count: 1, minMa: 66, maxMa: 68 }),
          loc({ country: "USA", state: "Wyoming", count: 1, minMa: 66, maxMa: 68 }),
        ],
      },
    });
    const guide = buildFieldGuide(g);
    expect(guide.heading.startsWith("The ")).toBe(true);
    expect(guide.lead).toContain("Tyrannosaurus, described by Osborn, was a genus of");
    expect(guide.body).toContain("Its fossils have mainly been found in");
    expect(guide.body).toContain("The map below plots 46 recorded fossil occurrences.");
    expect(guide.facts.map((f) => f.label)).toEqual([
      "Age range",
      "Occurrences",
      "Fossil range",
    ]);
    expect(guide.facts[1].value).toBe("46");
    expect(guide.notes.map((n) => n.title)).toEqual([
      "Classification",
      "Geologic age",
      "Fossil record",
    ]);
    expect(guide.notes[0].body).toContain("Classification follows Paleobiology Database.");
    expect(guide.notes[1].body).toContain("Mapped localities date to");
    expect(guide.notes[2].body).toContain("across 5 mapped localities");
  });

  it("omits facts and location notes when there are no locations", () => {
    const g = genus({
      post_title: "Australotitan",
      author: "Hocknull et al.",
      meta: {},
    });
    const guide = buildFieldGuide(g);
    expect(guide.facts).toEqual([]);
    expect(guide.notes).toEqual([]);
    expect(guide.lead).toBe("Australotitan, described by Hocknull et al., was a dinosaur genus from the Late Cretaceous.");
    expect(guide.body).toBe("");
  });
});
