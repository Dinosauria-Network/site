import { describe, it, expect } from "vitest";
import {
  buildClassificationChain,
  classificationClass,
  countGeneraByClade,
  describeGenusGroup,
  getClassification,
  getImmediateParent,
  isPlausibleClassification,
  rankLabel,
  splitClassification,
  type PbdbTaxonRecord,
} from "../lib/genus-taxonomy";
import type { Genus } from "../lib/genus-data";

/** Minimal PBDB `rel=all_parents` record (root → genus), like the live API. */
function rec(nam: string, rnk: number, tdf?: string): PbdbTaxonRecord {
  return { nam, rnk, ...(tdf ? { tdf } : {}) };
}

const T_REX_CHAIN: PbdbTaxonRecord[] = [
  rec("Life", 25),
  rec("Eucarya", 25),
  rec("Animalia", 23),
  rec("Bilateria", 25),
  rec("Chordata", 20),
  rec("Vertebrata", 19),
  rec("Reptilia", 17),
  rec("Diapsida", 25),
  rec("Archosauria", 25),
  rec("Dinosauria", 25),
  rec("Saurischia", 25),
  rec("Theropoda", 25),
  rec("Coelurosauria", 25),
  rec("Tyrannosauroidea", 10),
  rec("Tyrannosauridae", 9),
  rec("Tyrannosaurinae", 8),
  rec("Tyrannosaurus", 5),
];

function genusWith(chain: PbdbTaxonRecord[] | null, extra: Record<string, unknown> = {}): Genus {
  return {
    post_title: "Tyrannosaurus",
    author: "Osborn",
    taxonomy: [{ name: "Late Cretaceous" }],
    meta: chain
      ? {
          classification: {
            source: "Paleobiology Database",
            matchedName: "Tyrannosaurus",
            chain: buildClassificationChain(chain),
          },
        }
      : {},
    ...extra,
  } as unknown as Genus;
}

describe("buildClassificationChain", () => {
  it("keeps kingdom/phylum/class and every clade below class, dropping the preamble", () => {
    const chain = buildClassificationChain(T_REX_CHAIN);
    const names = chain.map((n) => n.name);
    expect(names[0]).toBe("Animalia");
    expect(names).toContain("Chordata");
    expect(names).toContain("Reptilia");
    expect(names).toContain("Dinosauria");
    expect(names).toContain("Theropoda");
    expect(names).toContain("Tyrannosauridae");
    // Above-kingdom filler and the superclass/subphylum ranks are dropped.
    expect(names).not.toContain("Life");
    expect(names).not.toContain("Bilateria");
    expect(names).not.toContain("Vertebrata");
    // The genus itself is excluded — it is the page title.
    expect(names).not.toContain("Tyrannosaurus");
  });

  it("labels ranks by name", () => {
    const chain = buildClassificationChain(T_REX_CHAIN);
    expect(chain.find((n) => n.name === "Animalia")?.rank).toBe("kingdom");
    expect(chain.find((n) => n.name === "Reptilia")?.rank).toBe("class");
    expect(chain.find((n) => n.name === "Dinosauria")?.rank).toBe("clade");
    expect(chain.find((n) => n.name === "Tyrannosauridae")?.rank).toBe("family");
  });

  it("handles a non-dinosaur chain (pterosaur) and a missing class", () => {
    const chain = buildClassificationChain([
      rec("Animalia", 23),
      rec("Chordata", 20),
      rec("Reptilia", 17),
      rec("Pterosauria", 25),
      rec("Pteranodon", 5),
    ]);
    expect(chain.map((n) => n.name)).toEqual([
      "Animalia",
      "Chordata",
      "Reptilia",
      "Pterosauria",
    ]);
  });

  it("keeps only the anchor class when PBDB lists several class-ranked nodes", () => {
    const chain = buildClassificationChain([
      rec("Animalia", 23),
      rec("Chordata", 20),
      rec("Osteichthyes", 17),
      rec("Reptilia", 17),
      rec("Dinosauria", 25),
      rec("Tyrannosaurus", 5),
    ]);
    expect(chain.map((n) => n.name)).toEqual([
      "Animalia",
      "Chordata",
      "Reptilia",
      "Dinosauria",
    ]);
  });

  it("keeps the class before the major group so birds retain their dinosaur clades", () => {
    const chain = buildClassificationChain([
      rec("Animalia", 23),
      rec("Chordata", 20),
      rec("Osteichthyes", 17),
      rec("Reptilia", 17),
      rec("Dinosauria", 25),
      rec("Theropoda", 25),
      rec("Paraves", 25),
      rec("Aves", 17),
      rec("Jeholornis", 5),
    ]);
    const names = chain.map((n) => n.name);
    expect(chain.find((n) => n.rank === "class")?.name).toBe("Reptilia");
    expect(names).toContain("Dinosauria");
    expect(names).toContain("Aves");
    expect(names).not.toContain("Osteichthyes");
  });

  it("returns an empty chain for no records", () => {
    expect(buildClassificationChain([])).toEqual([]);
  });

  it("skips informal ranks and consecutive duplicates", () => {
    const chain = buildClassificationChain([
      rec("Animalia", 23),
      rec("Reptilia", 17),
      rec("Reptilia", 17),
      rec("Dinosauria", 26),
      rec("Theropoda", 25),
      rec("Tyrannosaurus", 5),
    ]);
    expect(chain.map((n) => n.name)).toEqual(["Animalia", "Reptilia", "Theropoda"]);
  });
});

describe("isPlausibleClassification", () => {
  it("accepts reptiles and birds", () => {
    expect(isPlausibleClassification(buildClassificationChain(T_REX_CHAIN))).toBe(true);
    expect(
      isPlausibleClassification(
        buildClassificationChain([
          rec("Animalia", 23),
          rec("Reptilia", 17),
          rec("Dinosauria", 25),
          rec("Aves", 17),
          rec("Jeholornis", 5),
        ]),
      ),
    ).toBe(true);
  });

  it("rejects homonyms outside the dataset (plants, bivalves, placental mammals)", () => {
    const bivalve = buildClassificationChain([
      rec("Animalia", 23),
      rec("Mollusca", 20),
      rec("Bivalvia", 17),
      rec("Craspedodon", 5),
    ]);
    expect(isPlausibleClassification(bivalve)).toBe(false);
    expect(classificationClass(bivalve)).toBe("Bivalvia");
  });
});

describe("describeGenusGroup", () => {
  it("prefers the most specific dinosaur family", () => {
    expect(describeGenusGroup(genusWith(T_REX_CHAIN))).toBe("tyrannosaur dinosaur");
  });

  it("falls back to the broader clade when no family is mapped", () => {
    const chain = [
      rec("Animalia", 23),
      rec("Reptilia", 17),
      rec("Dinosauria", 25),
      rec("Saurischia", 25),
      rec("Sauropodomorpha", 25),
      rec("Sauropoda", 25),
      rec("Mysteryosauridae", 9),
      rec("Mysteryosaurus", 5),
    ];
    expect(describeGenusGroup(genusWith(chain))).toBe("sauropod dinosaur");
  });

  it("describes non-dinosaurs by their group", () => {
    const pterosaur = [
      rec("Animalia", 23),
      rec("Reptilia", 17),
      rec("Pterosauria", 25),
      rec("Pteranodon", 5),
    ];
    expect(describeGenusGroup(genusWith(pterosaur))).toBe("pterosaur");
  });

  it("returns undefined without classification data (legacy copy)", () => {
    expect(describeGenusGroup(genusWith(null))).toBeUndefined();
  });
});

describe("getClassification / getImmediateParent", () => {
  it("exposes the immediate parent for JSON-LD", () => {
    const c = getClassification(genusWith(T_REX_CHAIN));
    expect(getImmediateParent(c)).toEqual({ name: "Tyrannosaurinae", rank: "subfamily" });
  });

  it("ignores malformed metadata", () => {
    const g = { post_title: "X", taxonomy: [], meta: { classification: { chain: [] } } } as unknown as Genus;
    expect(getClassification(g)).toBeUndefined();
  });
});

describe("splitClassification", () => {
  it("leads with Dinosauria and demotes the vertebrate preamble", () => {
    const { above, main } = splitClassification(buildClassificationChain(T_REX_CHAIN));
    expect(above.map((n) => n.name)).toEqual(["Animalia", "Chordata", "Reptilia"]);
    expect(main[0].name).toBe("Dinosauria");
    expect(main.map((n) => n.name)).toContain("Tyrannosauridae");
    expect(main.map((n) => n.name)).not.toContain("Chordata");
  });

  it("uses the non-dinosaur group as the headline group too", () => {
    const { above, main } = splitClassification(
      buildClassificationChain([
        rec("Animalia", 23),
        rec("Chordata", 20),
        rec("Reptilia", 17),
        rec("Crocodylomorpha", 25),
        rec("Crocodyliformes", 25),
        rec("Macelognathus", 5),
      ]),
    );
    expect(above.map((n) => n.name)).toEqual(["Animalia", "Chordata", "Reptilia"]);
    expect(main[0].name).toBe("Crocodylomorpha");
  });

  it("falls back to just after the class when no major group is recognised", () => {
    const { above, main } = splitClassification(buildClassificationChain([
      rec("Animalia", 23),
      rec("Chordata", 20),
      rec("Reptilia", 17),
      rec("Archosauromorpha", 25),
      rec("Crocopoda", 25),
      rec("Zanclodon", 5),
    ]));
    expect(above.map((n) => n.name)).toEqual(["Animalia", "Chordata", "Reptilia"]);
    expect(main.map((n) => n.name)).toEqual(["Archosauromorpha", "Crocopoda"]);
  });

  it("keeps everything visible for an empty chain", () => {
    expect(splitClassification([])).toEqual({ above: [], main: [] });
  });
});

describe("countGeneraByClade", () => {
  it("counts nested clades and keeps only those present", () => {
    const counts = countGeneraByClade([
      genusWith(T_REX_CHAIN),
      genusWith([
        rec("Animalia", 23),
        rec("Reptilia", 17),
        rec("Dinosauria", 25),
        rec("Ornithischia", 25),
        rec("Ornithopoda", 25),
        rec("Triceratops", 5),
      ]),
    ]);
    const byName = Object.fromEntries(counts.map((c) => [c.name, c.count]));
    expect(byName.Dinosauria).toBe(2);
    expect(byName.Theropoda).toBe(1);
    expect(byName.Ornithopoda).toBe(1);
    expect(byName.Pterosauria).toBeUndefined();
  });
});

describe("rankLabel", () => {
  it("title-cases rank names", () => {
    expect(rankLabel("kingdom")).toBe("Kingdom");
    expect(rankLabel("subfamily")).toBe("Subfamily");
    expect(rankLabel("clade")).toBe("Clade");
  });
});
