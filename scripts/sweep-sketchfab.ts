/**
 * sweep-sketchfab.ts
 *
 * Find downloadable, reusable Sketchfab models for genera that have no 3D model
 * yet. Results are cached per genus in `.cache/sketchfab-sweep.json`, so the
 * sweep is resumable and re-running only fetches what is missing.
 *
 *   npm run models:sweep -- [--limit 200] [--genus carnotaurus] [--all] [--force]
 *
 * `--all` includes genera that already have a model (off by default, since the
 * site keeps one model set per genus). The report lists full-skeleton-looking
 * candidates first: the title mentioning skeleton/mount, or a face count that
 * implies a whole specimen rather than a single element.
 */

import fs from "fs";
import path from "path";
import { getAllGenera } from "../lib/genus-data";
import { mapSketchfabLicence, searchSketchfab } from "./lib/sketchfab";

interface Args {
  [key: string]: string | boolean;
}

interface Candidate {
  genus: string;
  uid: string;
  name: string;
  user: string;
  faces: number;
  licence: string;
  licenceId: string;
  pageUrl: string;
  description: string;
  looksLikeSkeleton: boolean;
}

const CACHE = path.join(process.cwd(), ".cache", "sketchfab-sweep.json");
const MIN_FACES = 40_000;
const SKELETON_WORDS = /skeleton|mount|mounted|articulat|whole body|full body|composite|reconstruction/i;

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function readCache(): Record<string, Candidate[]> {
  if (!fs.existsSync(CACHE)) return {};
  return JSON.parse(fs.readFileSync(CACHE, "utf8")) as Record<string, Candidate[]>;
}

function writeCache(cache: Record<string, Candidate[]>) {
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1) + "\n");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const limit = args.limit ? Number(args.limit) : Infinity;
  const onlyGenus = typeof args.genus === "string" ? args.genus : "";
  const includeCovered = args.all === true;
  const force = args.force === true;

  const index = JSON.parse(fs.readFileSync(path.join(process.cwd(), "_data", "fossil-models.json"), "utf8")) as Record<
    string,
    unknown[]
  >;
  const covered = new Set(Object.keys(index));

  const genera = getAllGenera()
    .map((g) => ({ slug: g.post_name, title: g.post_title }))
    .filter((g) => (onlyGenus ? g.slug === onlyGenus : true))
    .filter((g) => includeCovered || !covered.has(g.slug));

  const cache = readCache();
  let queried = 0;

  for (const g of genera) {
    if (queried >= limit) break;
    if (cache[g.slug] && !force) continue;

    const query = g.title.replace(/\s+/g, " ").trim();
    const found: Candidate[] = [];
    let cursor: string | undefined;

    let ok = false;
    for (let attempt = 0; attempt < 6 && !ok; attempt++) {
      cursor = undefined;
      try {
        for (let page = 0; page < 2; page++) {
          const { results, next } = await searchSketchfab(query, { count: 24, cursor });
          for (const r of results) {
            if (!r.titleMatches) continue;
            const licenceId = mapSketchfabLicence(r.licenceLabel);
            if (!licenceId) continue;
            if (r.faceCount < MIN_FACES) continue;
            if (found.some((f) => f.uid === r.uid)) continue;
            found.push({
              genus: g.slug,
              uid: r.uid,
              name: r.name,
              user: r.username,
              faces: r.faceCount,
              licence: r.licenceLabel,
              licenceId,
              pageUrl: r.pageUrl,
              description: r.description.replace(/\s+/g, " ").slice(0, 400),
              looksLikeSkeleton: SKELETON_WORDS.test(`${r.name} ${r.description}`),
            });
          }
          cursor = next ? new URL(next).searchParams.get("cursor") ?? undefined : undefined;
          if (!cursor) break;
          await sleep(800);
        }
        ok = true;
      } catch (err) {
        const message = (err as Error).message;
        if (message.includes("429") && attempt < 5) {
          await sleep(20000 * (attempt + 1));
          continue;
        }
        console.error(`✗ ${g.slug}: ${message}`);
        break;
      }
    }
    if (!ok) continue;

    cache[g.slug] = found;
    queried++;
    if (found.length) {
      const best = found.sort((a, b) => Number(b.looksLikeSkeleton) - Number(a.looksLikeSkeleton) || b.faces - a.faces)[0];
      console.log(`${g.slug.padEnd(24)} ${found.length} hit(s) — ${best.name.slice(0, 48)} (${best.faces.toLocaleString()} faces)`);
    }
    if (queried % 25 === 0) {
      writeCache(cache);
      console.log(`… ${queried} genera queried`);
    }
    await sleep(800);
  }

  writeCache(cache);

  const rows = Object.entries(cache)
    .filter(([slug]) => includeCovered || !covered.has(slug))
    .flatMap(([, list]) => list);
  const skeletons = rows.filter((r) => r.looksLikeSkeleton).sort((a, b) => b.faces - a.faces);

  console.log(`\n${rows.length} reusable candidates across ${new Set(rows.map((r) => r.genus)).size} genera`);
  console.log(`${skeletons.length} look like skeleton/mount scans:\n`);
  for (const r of skeletons.slice(0, 60)) {
    console.log(
      `${r.genus.padEnd(20)} ${String(r.faces).padStart(9)} | ${r.name.slice(0, 46).padEnd(46)} | ${r.user.slice(0, 16).padEnd(16)} | ${r.uid}`
    );
  }
  console.log(`\nfull report: ${path.relative(process.cwd(), CACHE)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
