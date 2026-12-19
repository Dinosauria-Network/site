/**
 * enrich-genus-taxonomy.ts
 *
 * Populate the genus classification sidecar `_data/genus-taxonomy.json`
 * (keyed by genus slug) from the Paleobiology Database parent chain:
 *
 *   https://paleobiodb.org/data1.2/taxa/list.json?name=<Genus>&rel=all_parents&show=attr
 *
 * The WordPress import only ever carried a `geological_time` term, so genus
 * pages could not say what kind of animal it was beyond "dinosaur". The
 * parent chain supplies kingdom/phylum/class plus the dinosaur clades
 * (Dinosauria → Theropoda → Coelurosauria → … → family), which drives the
 * page's Classification section, the richer intro and JSON-LD `parentTaxon`.
 *
 * The sidecar is deliberately separate from `genus-data.json`: this script
 * never rewrites the 2.3 MB genera file (so its diffs stay small), and
 * `lib/genus-data.ts` merges the sidecar into `genus.meta.classification`
 * at load time.
 *
 * Names are normalised exactly as in enrich-genus-locations.ts (wrapping
 * quotes/punctuation stripped, diacritics folded) because PBDB rejects e.g.
 * `“Gspsaurus”` / `Troödon` with HTTP 400.
 *
 * Usage:
 *   npx tsx scripts/enrich-genus-taxonomy.ts               # all genera
 *   npx tsx scripts/enrich-genus-taxonomy.ts --limit 50    # first 50
 *   npx tsx scripts/enrich-genus-taxonomy.ts --genus Triceratops
 *   npx tsx scripts/enrich-genus-taxonomy.ts --force       # ignore cache
 *   npx tsx scripts/enrich-genus-taxonomy.ts --dry-run     # print, don't write
 *
 * Cache: _data/pbdb-taxonomy-cache.json (gitignored) so re-runs are cheap and
 * a slow/failed run is resumable. Entries are tagged with CACHE_VERSION.
 */

import fs from 'fs';
import path from 'path';
import {
  buildClassificationChain,
  isPlausibleClassification,
  classificationClass,
  type ClassificationNode,
  type GenusClassification,
  type PbdbTaxonRecord,
} from '../lib/genus-taxonomy';

interface CacheEntry {
  fetchedAt: string;
  version: number;
  /** null = no usable match (unknown name, or a homonym outside the dataset). */
  chain: ClassificationNode[] | null;
  matchedName?: string;
  status?: string;
}

/**
 * 3 = class anchor before the first major group (birds keep Dinosauria) +
 * reject non-reptile/bird homonyms.
 */
const CACHE_VERSION = 3;

const DATA_PATH = path.join(process.cwd(), '_data', 'genus-data.json');
const OUT_PATH = path.join(process.cwd(), '_data', 'genus-taxonomy.json');
const CACHE_PATH = path.join(process.cwd(), '_data', 'pbdb-taxonomy-cache.json');
/**
 * Curated classification corrections keyed by slug. Applied after the PBDB
 * cache when writing the sidecar so reruns never revert a reviewed fix
 * (e.g. Micropachycephalosaurus → Pachycephalosauria per Fonseca et al. 2024).
 */
const OVERRIDES_PATH = path.join(process.cwd(), '_data', 'genus-taxonomy-overrides.json');

interface GenusEntry {
  post_name?: string;
  post_title?: string;
  meta?: Record<string, unknown>;
}

interface GenusDataFile {
  postTypes?: { genus?: GenusEntry[] };
}

type Cache = Record<string, CacheEntry>;

/** Strip wrapping quotes/punctuation and diacritics (e.g. “Gspsaurus”, Troödon). */
const normalizeTaxon = (name: string) =>
  name
    .replace(/^[^A-Za-z]+/, '')
    .replace(/[^A-Za-z]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

const parseArgs = () => {
  const args = process.argv.slice(2);
  const num = (flag: string, def: number) => {
    const i = args.indexOf(flag);
    const v = i >= 0 ? Number(args[i + 1]) : NaN;
    return Number.isFinite(v) && v > 0 ? v : def;
  };
  const genusIdx = args.indexOf('--genus');
  return {
    limit: num('--limit', Infinity),
    onlyGenus: genusIdx >= 0 ? args[genusIdx + 1] : null,
    force: args.includes('--force'),
    dryRun: args.includes('--dry-run'),
  };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readCache(): Cache {
  try {
    return JSON.parse(fs.readFileSync(CACHE_PATH, 'utf-8')) as Cache;
  } catch {
    return {};
  }
}

function writeCache(cache: Cache) {
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache));
}

function readOverrides(): Record<string, GenusClassification> {
  try {
    const raw = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf-8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

/** Fetch the PBDB parent chain for one genus. Throws on transport failure. */
async function fetchClassification(taxon: string): Promise<{
  chain: ClassificationNode[] | null;
  matchedName?: string;
  status?: string;
}> {
  const queryName = normalizeTaxon(taxon);
  if (!queryName) return { chain: null };

  const url =
    'https://paleobiodb.org/data1.2/taxa/list.json' +
    `?name=${encodeURIComponent(queryName)}&rel=all_parents&show=attr`;
  const res = await fetch(url, {
    headers: {
      'user-agent': 'DinosauriaNetwork/1.0 (https://dinosauria.net; mailto:research@dinosauria.net)',
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    // Throw rather than caching an empty result: a transport failure is not
    // evidence that PBDB has no such genus.
    throw new Error(`PBDB HTTP ${res.status} for ${queryName} (from "${taxon}")`);
  }
  const data = (await res.json()) as { records?: PbdbTaxonRecord[] };
  const records = data.records ?? [];
  if (records.length === 0) return { chain: null };

  const self = records[records.length - 1];
  // Only accept a chain that ends at a genus; anything else means the name
  // resolved to a different rank and would mislabel the page.
  if (Number(self?.rnk) !== 5) {
    return { chain: null, matchedName: self?.nam, status: self?.tdf };
  }

  const chain = buildClassificationChain(records);
  if (!chain.length) return { chain: null, matchedName: self?.nam };

  // A name that resolves to a plant, bivalve or placental mammal is a PBDB
  // homonym (the dinosaur Craspedodon vs. the bivalve Craspedodon), not this
  // genus. Leave it unclassified rather than putting a fern on a dinosaur page.
  if (!isPlausibleClassification(chain)) {
    const cls = classificationClass(chain) ?? 'unknown class';
    const note = self?.tdf ? `${self.tdf}; ` : '';
    return {
      chain: null,
      matchedName: self?.nam,
      status: `${note}homonym: PBDB match is ${cls}`,
    };
  }

  return {
    chain,
    matchedName: self?.nam,
    status: self?.tdf,
  };
}

async function main() {
  const { limit, onlyGenus, force, dryRun } = parseArgs();
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf-8')) as GenusDataFile;
  const genera: GenusEntry[] = raw?.postTypes?.genus ?? [];
  if (!genera.length) {
    console.error('No genera found in', DATA_PATH);
    process.exit(1);
  }

  const cache = readCache();
  let processed = 0;
  let skipped = 0;
  let withData = 0;
  let noMatch = 0;

  for (const genus of genera) {
    if (onlyGenus && genus.post_name !== onlyGenus.toLowerCase() && genus.post_title !== onlyGenus) {
      continue;
    }
    if (processed >= limit) break;
    const taxon = genus.post_title as string;
    if (!taxon) continue;

    const cached = cache[taxon];
    if (cached && cached.version === CACHE_VERSION && !force) {
      processed++;
      if (cached.chain) withData++;
      else noMatch++;
      continue;
    }

    process.stdout.write(`  ${taxon}… `);
    try {
      const result = await fetchClassification(taxon);
      cache[taxon] = {
        fetchedAt: new Date().toISOString(),
        version: CACHE_VERSION,
        chain: result.chain,
        matchedName: result.matchedName,
        status: result.status,
      };
      // Cache is scratch (gitignored) and makes the run resumable, so it is
      // written even on --dry-run; only the sidecar is left untouched.
      writeCache(cache);
      processed++;
      if (result.chain) withData++;
      else noMatch++;
      console.log(
        result.chain
          ? `${result.chain.length} ranks`
          : result.status ?? 'no PBDB match',
      );
    } catch (e) {
      console.warn(`failed: ${String(e).slice(0, 140)}`);
      skipped++;
    }
    // Be polite to the public API.
    await sleep(180);
  }

  if (dryRun) {
    console.log(
      `\n[dry-run] Processed ${processed} genus entries (${withData} classified, ${noMatch} no match), skipped ${skipped}. Nothing written.`,
    );
    return;
  }

  writeSidecar(genera, cache);
  console.log(
    `\nProcessed ${processed} genus entries (${withData} classified, ${noMatch} no match), skipped ${skipped}. Wrote ${OUT_PATH}.`,
  );
}

/** Build _data/genus-taxonomy.json from the cache, keyed by slug. */
function writeSidecar(genera: GenusEntry[], cache: Cache) {
  const overrides = readOverrides();
  const out: Record<string, GenusClassification> = {};
  for (const genus of genera) {
    const slug = genus.post_name;
    if (!slug) continue;
    if (overrides[slug]) {
      out[slug] = overrides[slug];
      continue;
    }
    const entry = cache[genus.post_title as string];
    if (!entry?.chain?.length) continue;
    out[slug] = {
      source: 'Paleobiology Database',
      ...(entry.matchedName ? { matchedName: entry.matchedName } : {}),
      ...(entry.status ? { status: entry.status } : {}),
      chain: entry.chain,
    };
  }
  // Curated entries for names PBDB does not index (e.g. 2026 descriptions).
  for (const [slug, override] of Object.entries(overrides)) {
    if (!out[slug]) out[slug] = override;
  }
  // Compact one-line JSON: ~1.4 MB, and one stable line per run in diffs.
  fs.writeFileSync(OUT_PATH, JSON.stringify(out) + '\n');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
