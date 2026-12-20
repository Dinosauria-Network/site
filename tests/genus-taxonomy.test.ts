import { describe, it, expect } from "vitest";
import {
  buildClassificationChain,
  chainNames,
  classificationClass,
  countGeneraByClade,
  describeGenusGroup,
  getClassification,
  getImmediateParent,
  isPlausibleClassification,
  isDinosaurLineage,
  rankLabel,
  classificationLineage,
  type PbdbTaxonRecord,
} from "../lib/genus-taxonomy";
import { getGenusBySlug, type Genus } from "../lib/genus-data";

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

describe("classificationLineage", () => {
  it("starts at Dinosauria and drops the vertebrate preamble", () => {
    const lineage = classificationLineage(buildClassificationChain(T_REX_CHAIN));
    expect(lineage[0].name).toBe("Dinosauria");
    expect(lineage.map((n) => n.name)).toContain("Tyrannosauridae");
    for (const dropped of ["Animalia", "Chordata", "Reptilia", "Diapsida", "Archosauria"]) {
      expect(lineage.map((n) => n.name)).not.toContain(dropped);
    }
  });

  it("uses the deepest known group for non-dinosaurs", () => {
    const croc = classificationLineage(
      buildClassificationChain([
        rec("Animalia", 23),
        rec("Chordata", 20),
        rec("Reptilia", 17),
        rec("Crocodylomorpha", 25),
        rec("Crocodyliformes", 25),
        rec("Macelognathus", 5),
      ]),
    );
    expect(croc.map((n) => n.name)).toEqual(["Crocodylomorpha", "Crocodyliformes"]);
  });

  it("does not let a bird collapse to Aves alone", () => {
    const bird = classificationLineage(
      buildClassificationChain([
        rec("Animalia", 23),
        rec("Chordata", 20),
        rec("Reptilia", 17),
        rec("Dinosauria", 25),
        rec("Theropoda", 25),
        rec("Paraves", 25),
        rec("Aves", 17),
        rec("Jeholornis", 5),
      ]),
    );
    expect(bird[0].name).toBe("Dinosauria");
    expect(bird.map((n) => n.name)).toContain("Aves");
  });

  it("falls back to everything after the class when no group is recognised", () => {
    const lineage = classificationLineage(buildClassificationChain([
      rec("Animalia", 23),
      rec("Chordata", 20),
      rec("Reptilia", 17),
      rec("Pseudosuchia", 25),
      rec("Suchia", 25),
      rec("Zatomus", 5),
    ]));
    expect(lineage.map((n) => n.name)).toEqual(["Pseudosuchia", "Suchia"]);
  });

  it("returns nothing for an empty chain", () => {
    expect(classificationLineage([])).toEqual([]);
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

  it("never offers non-dinosaur clades as filters", () => {
    const counts = countGeneraByClade([
      genusWith([
        rec("Animalia", 23),
        rec("Reptilia", 17),
        rec("Archosauria", 25),
        rec("Pseudosuchia", 25),
        rec("Crocodylomorpha", 25),
        rec("Kemkemia", 5),
      ]),
      genusWith([
        rec("Animalia", 23),
        rec("Reptilia", 17),
        rec("Pterosauria", 25),
        rec("Pteranodon", 5),
      ]),
      genusWith([
        rec("Animalia", 23),
        rec("Reptilia", 17),
        rec("Squamata", 25),
        rec("Mosasaurus", 5),
      ]),
    ]);
    expect(counts).toEqual([]);
  });
});

describe("rankLabel", () => {
  it("title-cases rank names", () => {
    expect(rankLabel("kingdom")).toBe("Kingdom");
    expect(rankLabel("subfamily")).toBe("Subfamily");
    expect(rankLabel("clade")).toBe("Clade");
  });
});

describe("isDinosaurLineage", () => {
  const withChain = (chain: PbdbTaxonRecord[], post_name = "testgenus") =>
    genusWith(chain, { post_name });

  it("includes Dinosauromorpha and everything beyond it", () => {
    expect(isDinosaurLineage(withChain(T_REX_CHAIN))).toBe(true);
    expect(
      isDinosaurLineage(
        withChain([
          rec("Animalia", 23),
          rec("Reptilia", 17),
          rec("Archosauria", 25),
          rec("Ornithodira", 25),
          rec("Dinosauromorpha", 25),
          rec("Dinosauriformes", 25),
          rec("Marasuchus", 5),
        ]),
      ),
    ).toBe(true);
  });

  it("includes close dinosaurian groups PBDB files elsewhere", () => {
    expect(
      isDinosaurLineage(
        withChain([
          rec("Animalia", 23),
          rec("Reptilia", 17),
          rec("Archosauria", 25),
          rec("Theropodomorpha", 25),
          rec("Herrerasauria", 25),
          rec("Caseosaurus", 5),
        ]),
      ),
    ).toBe(true);
    expect(
      isDinosaurLineage(
        withChain([
          rec("Animalia", 23),
          rec("Reptilia", 17),
          rec("Archosauria", 25),
          rec("Ornithodira", 25),
          rec("Pterosauromorpha", 25),
          rec("Lagerpetidae", 25),
          rec("Dromomeron", 5),
        ]),
      ),
    ).toBe(true);
  });

  it("excludes definite non-dinosaurs outside the lineage", () => {
    expect(
      isDinosaurLineage(
        withChain([
          rec("Animalia", 23),
          rec("Reptilia", 17),
          rec("Archosauria", 25),
          rec("Pseudosuchia", 25),
          rec("Crocodylomorpha", 25),
          rec("Macelognathus", 5),
        ]),
      ),
    ).toBe(false);
  });

  it("keeps contested possible dinosaurimorphs and unclassified names", () => {
    expect(
      isDinosaurLineage(
        withChain(
          [
            rec("Animalia", 23),
            rec("Reptilia", 17),
            rec("Archosauria", 25),
            rec("Pseudosuchia", 25),
            rec("Crocodylomorpha", 25),
            rec("Lukousaurus", 5),
          ],
          "lukousaurus",
        ),
      ),
    ).toBe(true);
    expect(isDinosaurLineage(genusWith(null, { post_name: "newgenus" }))).toBe(true);
  });
});

describe("curated classification overrides", () => {
  it("places Micropachycephalosaurus in Pachycephalosauria, not Ceratopsia", () => {
    const genus = getGenusBySlug("micropachycephalosaurus");
    expect(genus).not.toBeNull();
    const names = chainNames(genus!);
    expect(names).toContain("Pachycephalosauria");
    expect(names).not.toContain("Ceratopsia");
    expect(describeGenusGroup(genus!)).toBe("pachycephalosaur dinosaur");
    expect(getClassification(genus!)?.status).toMatch(/Fonseca et al\. \(2024/);
  });

  it("classifies Jiangzhousaurus from its 2026 original description (not PBDB)", () => {
    const genus = getGenusBySlug("jiangzhousaurus");
    expect(genus).not.toBeNull();
    const classification = getClassification(genus!);
    expect(chainNames(genus!)).toContain("Metriacanthosauridae");
    expect(classification?.source).toMatch(/Dai et al\. 2026/);
    expect(describeGenusGroup(genus!)).toBe("metriacanthosaurid dinosaur");
  });
});
