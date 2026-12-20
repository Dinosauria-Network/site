import type { Genus } from "./genus-data";

/**
 * Genus classification data (kingdom → genus), sourced from the Paleobiology
 * Database parent chain.
 *
 * The WordPress import only carried a `geological_time` term per genus, so
 * pages could say nothing about what kind of animal it was beyond "dinosaur".
 * `scripts/enrich-genus-taxonomy.ts` fills `meta.classification` from
 *
 *   https://paleobiodb.org/data1.2/taxa/list.json?name=<Genus>&rel=all_parents&show=attr
 *
 * which returns the full parent chain (root → genus). This module holds the
 * pure parsing/labelling logic so it can be unit-tested without the network.
 */

/** PBDB numeric rank → display name (see PBDB "List of taxonomic ranks"). */
export const RANK_NAMES: Record<number, string> = {
  2: "subspecies",
  3: "species",
  4: "subgenus",
  5: "genus",
  6: "subtribe",
  7: "tribe",
  8: "subfamily",
  9: "family",
  10: "superfamily",
  11: "infraorder",
  12: "suborder",
  13: "order",
  14: "superorder",
  15: "infraclass",
  16: "subclass",
  17: "class",
  18: "superclass",
  19: "subphylum",
  20: "phylum",
  21: "superphylum",
  22: "subkingdom",
  23: "kingdom",
  25: "clade",
  26: "informal",
};

/** Title-case label for a stored rank name, e.g. "subfamily" → "Subfamily". */
export function rankLabel(rank: string): string {
  return rank.charAt(0).toUpperCase() + rank.slice(1);
}

export interface ClassificationNode {
  name: string;
  /** Lower-case rank name from RANK_NAMES, e.g. "family" or "clade". */
  rank: string;
}

export interface GenusClassification {
  source: string;
  /** The PBDB taxon the chain was built from (may differ by diacritics). */
  matchedName?: string;
  /** PBDB status note when the name is a synonym / nomen dubium. */
  status?: string;
  /** Ordered root → immediate parent of the genus (excludes the genus itself). */
  chain: ClassificationNode[];
}

/** The subset of a PBDB taxon record we read. */
export interface PbdbTaxonRecord {
  nam?: string;
  rnk?: number | string;
  /** Difference note, e.g. "subjective synonym of" / "nomen dubium". */
  tdf?: string;
}

/**
 * Groups that mark the start of the animal lineage a genus actually belongs
 * to. The class anchor is chosen just before the first one of these, so a
 * bird keeps its dinosaur clades (Reptilia → … → Dinosauria → … → Aves)
 * instead of anchoring on Aves and throwing Dinosauria away.
 */
const MAJOR_GROUPS = new Set([
  "Dinosauria",
  "Pterosauria",
  "Pterosauromorpha",
  "Crocodylomorpha",
  "Squamata",
  "Testudines",
  "Ichthyosauria",
  "Plesiosauria",
  "Synapsida",
  "Mammaliaformes",
  "Aves",
  "Archosauriformes",
  "Archosauria",
]);

/**
 * Classes this dataset is expected to contain. The genera table is a
 * Mesozoic reptile/bird database, so a name that resolves to a plant,
 * bivalve or placental mammal is a PBDB homonym (e.g. the dinosaur
 * Craspedodon vs. the bivalve Craspedodon), not this genus.
 */
const ACCEPTED_CLASSES = new Set(["Reptilia", "Aves"]);

/** The class node of a built chain, if any. */
export function classificationClass(chain: ClassificationNode[]): string | undefined {
  return chain.find((n) => n.rank === "class")?.name;
}

/** False when the chain lands outside the dataset's animal groups (homonym). */
export function isPlausibleClassification(chain: ClassificationNode[]): boolean {
  const cls = classificationClass(chain);
  return cls !== undefined && ACCEPTED_CLASSES.has(cls);
}

/**
 * Turn a PBDB `rel=all_parents` record list (ordered root → genus) into the
 * display chain stored in `meta.classification`.
 *
 * Keeps kingdom, phylum, the class the genus actually belongs to, then every
 * node below it (the dinosaur clades and family-level ranks that distinguish
 * one genus from another), and drops the genus itself. Informal nodes are
 * skipped.
 */
export function buildClassificationChain(records: PbdbTaxonRecord[]): ClassificationNode[] {
  const parsed = records
    .map((r) => ({
      name: (r.nam ?? "").trim(),
      rnk: Number(r.rnk),
    }))
    .filter((r) => r.name && Number.isFinite(r.rnk) && r.rnk !== 26);

  if (parsed.length === 0) return [];

  let firstMajor = parsed.findIndex((n) => MAJOR_GROUPS.has(n.name));
  if (firstMajor < 0) firstMajor = parsed.length;

  // Anchor = the class nearest the genus but above its major group. PBDB
  // lists several class-ranked nodes in the vertebrate preamble
  // (Osteichthyes, Reptilia…); anchoring on the last one before Dinosauria
  // keeps Reptilia, anchoring on the last one overall would keep Aves for
  // birds and drop Dinosauria.
  let anchor = -1;
  for (let i = 0; i < firstMajor; i++) {
    if (parsed[i].rnk === 17) anchor = i;
  }
  if (anchor < 0) {
    for (let i = 0; i < parsed.length; i++) {
      if (parsed[i].rnk === 17) anchor = i;
    }
  }
  // No class at all: start at the phylum (keeping the kingdom).
  if (anchor < 0) {
    const phylum = parsed.findIndex((n) => n.rnk === 20);
    anchor = phylum >= 0 ? phylum : 0;
  }

  const chain: ClassificationNode[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const node = parsed[i];
    // Above the anchor, keep only kingdom and phylum — PBDB lists several
    // "class"-ranked nodes in the vertebrate preamble and only the anchor
    // class is the genus's real class.
    if (i < anchor && node.rnk !== 23 && node.rnk !== 20) continue;
    if (i === parsed.length - 1 && node.rnk === 5) continue; // the genus itself
    const rank = RANK_NAMES[node.rnk] ?? "clade";
    if (chain.length > 0 && chain[chain.length - 1].name === node.name) continue;
    chain.push({ name: node.name, rank });
  }
  return chain;
}

/** Read `meta.classification`, tolerating absent/legacy data. */
export function getClassification(genus: Genus): GenusClassification | undefined {
  const raw = genus.meta?.classification;
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Partial<GenusClassification>;
  if (!Array.isArray(c.chain) || c.chain.length === 0) return undefined;
  return {
    source: typeof c.source === "string" ? c.source : "Paleobiology Database",
    matchedName: typeof c.matchedName === "string" ? c.matchedName : undefined,
    status: typeof c.status === "string" ? c.status : undefined,
    chain: c.chain.filter(
      (n): n is ClassificationNode =>
        Boolean(n) && typeof n.name === "string" && typeof n.rank === "string",
    ),
  };
}

/** Immediate parent of the genus (last node of the chain), for JSON-LD. */
export function getImmediateParent(
  classification: GenusClassification | undefined,
): ClassificationNode | undefined {
  return classification?.chain[classification.chain.length - 1];
}

/** Names of every node in the chain, for filtering/grouping. */
export function chainNames(genus: Genus): string[] {
  return getClassification(genus)?.chain.map((n) => n.name) ?? [];
}

/**
 * Descriptors keyed by clade/family name. Scanned most-specific-first (from
 * the end of the chain), so a hadrosaur is a "hadrosaur", not just an
 * "ornithopod", and a tyrannosaur is a "tyrannosaur", not just a "theropod".
 */
const DINOSAUR_DESCRIPTORS: Record<string, string> = {
  // Theropod families/groups
  Tyrannosauridae: "tyrannosaur",
  Spinosauridae: "spinosaurid",
  Carcharodontosauridae: "carcharodontosaurid",
  Allosauridae: "allosaurid",
  Metriacanthosauridae: "metriacanthosaurid",
  Megalosauridae: "megalosaurid",
  Compsognathidae: "compsognathid",
  Coelophysidae: "coelophysid",
  Dilophosauridae: "dilophosaurid",
  Ceratosauridae: "ceratosaurid",
  Abelisauridae: "abelisaurid",
  Noasauridae: "noasaurid",
  Dromaeosauridae: "dromaeosaur",
  Troodontidae: "troodontid",
  Oviraptoridae: "oviraptorid",
  Therizinosauridae: "therizinosaur",
  Ornithomimidae: "ornithomimosaur",
  Aves: "avialan",
  // Sauropods
  Titanosauria: "titanosaur",
  Brachiosauridae: "brachiosaurid",
  Diplodocidae: "diplodocid",
  Dicraeosauridae: "dicraeosaurid",
  Rebbachisauridae: "rebbachisaurid",
  Mamenchisauridae: "mamenchisaurid",
  Cetiosauridae: "cetiosaurid",
  // Ornithischians
  Hadrosauridae: "hadrosaur",
  Iguanodontidae: "iguanodontid",
  Ceratopsidae: "ceratopsid",
  Protoceratopsidae: "protoceratopsid",
  Pachycephalosauridae: "pachycephalosaurid",
  Stegosauridae: "stegosaurid",
  Ankylosauridae: "ankylosaurid",
  Nodosauridae: "nodosaurid",
  // Broader dinosaur clades
  Theropoda: "theropod",
  Sauropoda: "sauropod",
  Sauropodomorpha: "sauropodomorph",
  Ornithopoda: "ornithopod",
  Ceratopsia: "ceratopsian",
  Pachycephalosauria: "pachycephalosaur",
  Stegosauria: "stegosaur",
  Ankylosauria: "ankylosaur",
  Thyreophora: "thyreophoran",
  Marginocephalia: "marginocephalian",
  Ornithischia: "ornithischian",
  Saurischia: "saurischian",
};

/** Non-dinosaur groups the database also contains (pterosaurs, marine reptiles…). */
const NON_DINOSAUR_DESCRIPTORS: Record<string, string> = {
  Pterosauria: "pterosaur",
  Crocodylomorpha: "crocodylomorph",
  Squamata: "squamate reptile",
  Testudines: "turtle",
  Ichthyosauria: "ichthyosaur",
  Plesiosauria: "plesiosaur",
  Mammaliaformes: "mammaliaform",
  Mammalia: "mammal",
  Dinosauriformes: "dinosauromorph",
  Dinosauromorpha: "dinosauromorph",
  Lagerpetidae: "lagerpetid",
  Herrerasauria: "herrerasaur",
  Pseudosuchia: "pseudosuchian reptile",
  Teratosauridae: "archosaur",
  Archosauriformes: "archosauriform reptile",
};

const CLASS_DESCRIPTORS: Record<string, string> = {
  Reptilia: "reptile",
  Aves: "bird",
  Mammalia: "mammal",
  Amphibia: "amphibian",
};

/**
 * Human-readable animal group for a genus, e.g. "theropod dinosaur",
 * "pterosaur", "crocodylomorph". Returns undefined when the genus has no
 * classification data, so callers can keep the legacy "dinosaur genus" copy.
 */
export function describeGenusGroup(genus: Genus): string | undefined {
  const classification = getClassification(genus);
  if (!classification) return undefined;
  const names = classification.chain.map((n) => n.name);
  const has = (n: string) => names.includes(n);

  if (has("Dinosauria")) {
    for (let i = names.length - 1; i >= 0; i--) {
      const d = DINOSAUR_DESCRIPTORS[names[i]];
      if (d) return `${d} dinosaur`;
    }
    return "dinosaur";
  }

  for (let i = names.length - 1; i >= 0; i--) {
    const d = NON_DINOSAUR_DESCRIPTORS[names[i]];
    if (d) return d;
  }
  for (let i = names.length - 1; i >= 0; i--) {
    const d = CLASS_DESCRIPTORS[names[i]];
    if (d) return d;
  }
  return "prehistoric reptile";
}

/**
 * Groups that name "what kind of animal this is" for display purposes. The
 * split takes the *deepest* one present in the chain, so a tyrannosaur
 * headlines at `Dinosauria` (families are more specific but still inside it),
 * a crocodylomorph at `Crocodylomorpha`, a lagerpetid at `Pterosauromorpha`.
 */
const HEADLINE_GROUPS = new Set([
  "Dinosauria",
  "Pterosauria",
  "Pterosauromorpha",
  "Crocodylomorpha",
  "Squamata",
  "Testudines",
  "Ichthyosauria",
  "Plesiosauria",
  "Synapsida",
  "Mammaliaformes",
  "Dinosauriformes",
  "Dinosauromorpha",
  "Herrerasauria",
  "Archosauriformes",
  "Archosauria",
]);

/**
 * The lineage worth showing on a genus page, from the group that identifies
 * the animal down to its immediate parent.
 *
 * This is a dinosaur site: `Dinosauria → Theropoda → … → Tyrannosauridae` is
 * the part a reader came for. Kingdom/phylum/class ("Animalia › Chordata ›
 * Reptilia") and the half-dozen nodes in between (Eureptilia, Diapsida,
 * Archosauromorpha, Crocopoda, Archosauriformes, Archosauria) are dropped:
 * they are identical on every page, add no ranking value, and bury the
 * interesting half of the chain. The full chain stays in
 * `meta.classification` (and JSON-LD carries `parentTaxon`), so nothing is
 * lost — only the display is narrowed.
 */
export function classificationLineage(chain: ClassificationNode[]): ClassificationNode[] {
  if (chain.length === 0) return [];

  // Deepest known group wins: `Dinosauria` for dinosaurs (including birds),
  // the closest named non-dinosaur group for everything else.
  for (let i = chain.length - 1; i >= 0; i--) {
    if (HEADLINE_GROUPS.has(chain[i].name)) return chain.slice(i);
  }

  // No recognised group: lead with whatever follows the class (e.g. a lone
  // "Pseudosuchia › Suchia › Teratosauridae").
  const classIndex = chain.findIndex((n) => n.rank === "class");
  return classIndex >= 0 ? chain.slice(classIndex + 1) : chain;
}

/**
 * Major dinosaur clades worth offering as browse filters, in display order.
 * Only groups present in the data are returned, with the number of genera
 * under each (including nested clades). Non-dinosaur groups in the wider
 * reptile dataset (pterosaurs, crocodylomorphs, squamates) are deliberately
 * excluded: `/genera` is the dinosaur browse.
 */
export const MAJOR_CLADES = [
  "Dinosauria",
  "Saurischia",
  "Theropoda",
  "Sauropodomorpha",
  "Sauropoda",
  "Ornithischia",
  "Thyreophora",
  "Stegosauria",
  "Ankylosauria",
  "Ornithopoda",
  "Marginocephalia",
  "Ceratopsia",
  "Pachycephalosauria",
] as const;

/**
 * Groups whose presence puts a genus in the dinosaur lineage: Dinosauromorpha
 * and everything more derived (Dinosauriformes, Dinosauria), plus groups
 * PBDB splits off differently but that are still dinosaurian or classic
 * dinosauromorphs.
 */
const DINOSAUR_LINEAGE_GROUPS = new Set([
  "Dinosauria",
  "Dinosauromorpha",
  "Dinosauriformes",
  // Some theropodomorph dinosaurs have no Dinosauria node in their PBDB chain.
  "Herrerasauria",
  // Traditionally dinosauromorphs; PBDB now places them under Pterosauromorpha.
  "Lagerpetidae",
]);

/**
 * Out-of-lineage names whose affinities are genuinely contested and could
 * still turn out to be dinosaurian/dinosauromorph (not just a crocodylomorph
 * or other clearly non-dinosaur archosaur).
 */
const POSSIBLY_DINOSAURIAN = new Set([
  "lukousaurus", // disputed theropod dinosaur vs. crocodylomorph
]);

/**
 * True for the genera the site treats as dinosaurs: Dinosauromorpha and
 * everything beyond it, plus possible dinosaurimorphs. Unclassified genera
 * are kept because there is no evidence placing them outside the lineage and
 * they are unresolved names from the dinosaur source list.
 */
export function isDinosaurLineage(genus: Genus): boolean {
  const names = chainNames(genus);
  if (names.length === 0) return true;
  if (names.some((name) => DINOSAUR_LINEAGE_GROUPS.has(name))) return true;
  return POSSIBLY_DINOSAURIAN.has(genus.post_name);
}

/** Count genera per major clade (only clades with at least one genus). */
export function countGeneraByClade(genera: Genus[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const genus of genera) {
    const names = new Set(chainNames(genus));
    for (const clade of MAJOR_CLADES) {
      if (names.has(clade)) counts.set(clade, (counts.get(clade) ?? 0) + 1);
    }
  }
  return MAJOR_CLADES.filter((c) => counts.has(c)).map((name) => ({
    name,
    count: counts.get(name) as number,
  }));
}
