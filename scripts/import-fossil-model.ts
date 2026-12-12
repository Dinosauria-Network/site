/**
 * import-fossil-model.ts
 *
 * Import a scientific surface scan (binary STL) as a web-ready, rotatable 3D
 * model on a genus page.
 *
 *   npm run models:import -- \
 *     --genus aquilops \
 *     --id omnh-34557-cranium \
 *     --label "Cranium" \
 *     --element skull \
 *     --specimen "OMNH 34557 (holotype)" \
 *     --file https://upload.wikimedia.org/wikipedia/commons/a/a4/Aquilops_cranium_scan.stl \
 *     --licence cc-by-2.5 \
 *     --credit "Andrew A. Farke et al., PLOS ONE (CC BY 2.5)" \
 *     --source-name "Wikimedia Commons" \
 *     --source-url "https://commons.wikimedia.org/wiki/File:Aquilops_cranium_scan.stl" \
 *     --scan-method photogrammetry \
 *     --note "Surface scan of the right side of the cranium."
 *
 * Sketchfab sources skip --file/--licence/--credit/--source-url: pass the model
 * uid and the importer fills licence, credit and source from the API and streams
 * the GLB with SKETCHFAB_TOKEN (load it with
 * NODE_OPTIONS="-r dotenv/config").
 *
 *   NODE_OPTIONS="-r dotenv/config" npm run models:import -- \
 *     --genus carnotaurus --id magorius-skeleton --label "Skeleton" \
 *     --element skeleton --specimen "Carnotaurus sastrei" \
 *     --sketchfab 04c8d6e0e1794091aeae0d2f54cca43b
 *
 * The mesh is welded, decimated to `--target-tris` (default 150k), quantised and
 * written to public/models/<genus>/<id>.glb. A poster still is rendered from the
 * decimated mesh to public/images/models/<genus>/<id>.jpg so the viewer has
 * something to show while the model downloads.
 *
 * The row is written to _data/fossil-models.json with `verified: false`. Flip it
 * (or pass --verify) only after checking the specimen really is this genus and
 * the credit/licence are right. `npm run models:pending` lists unverified rows.
 */

import fs from "fs";
import path from "path";
import sharp from "sharp";
import { getAllGenera } from "../lib/genus-data";
import { LICENCES, REUSABLE_LICENCES } from "../lib/fossil-models";
import type { FossilElement, FossilModel, FossilModelIndex, ModelLicenceId } from "../lib/fossil-models";
import {
  bounds,
  computeOcclusion,
  normalise,
  readGlb,
  readStl,
  renderPoster,
  simplify,
  weld,
  writeGlb,
} from "./lib/mesh-pipeline";
import { mapSketchfabLicence, sketchfabDownload, sketchfabModel } from "./lib/sketchfab";

interface Args {
  [key: string]: string | boolean;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

const ELEMENTS: FossilElement[] = [
  "skull",
  "jaw",
  "teeth",
  "vertebrae",
  "postcrania",
  "skeleton",
  "endocast",
  "other",
];

const SCAN_METHODS = ["photogrammetry", "ct", "laser", "structured-light", "unknown"] as const;

function fail(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

async function fetchToTemp(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const dir = path.join(process.cwd(), ".cache", "models");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, path.basename(new URL(url).pathname));
  fs.writeFileSync(file, buf);
  return file;
}

function readIndex(): FossilModelIndex {
  const file = path.join(process.cwd(), "_data", "fossil-models.json");
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, "utf8")) as FossilModelIndex;
}

function writeIndex(index: FossilModelIndex) {
  const file = path.join(process.cwd(), "_data", "fossil-models.json");
  const sorted: FossilModelIndex = {};
  for (const slug of Object.keys(index).sort()) sorted[slug] = index[slug];
  fs.writeFileSync(file, JSON.stringify(sorted, null, 2) + "\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const slug = typeof args.genus === "string" ? args.genus : "";
  const id = typeof args.id === "string" ? args.id : "";
  const label = typeof args.label === "string" ? args.label : "";
  let source = typeof args.file === "string" ? args.file : "";
  const specimen = typeof args.specimen === "string" ? args.specimen : "";
  let licenceId = typeof args.licence === "string" ? (args.licence as ModelLicenceId) : undefined;
  let credit = typeof args.credit === "string" ? args.credit : "";
  let sourceName = typeof args.source === "string" ? args.source : "Unknown source";
  let sourceUrl = typeof args["source-url"] === "string" ? args["source-url"] : "";
  const sketchfabUid = typeof args.sketchfab === "string" ? args.sketchfab : "";
  const element = (typeof args.element === "string" ? args.element : "other") as FossilElement;
  const scanMethod = (typeof args["scan-method"] === "string" ? args["scan-method"] : "unknown") as
    (typeof SCAN_METHODS)[number];
  const targetTris = Number(args["target-tris"] ?? 150_000);
  const rotateX = Number(args["rotate-x"] ?? -90);
  const rotateY = Number(args["rotate-y"] ?? 0);
  const rotateZ = Number(args["rotate-z"] ?? 0);
  const realLengthMm = args["real-length-mm"] ? Number(args["real-length-mm"]) : undefined;
  const notes = typeof args.note === "string" ? [args.note] : [];
  const cameraOrbit = typeof args["camera-orbit"] === "string" ? args["camera-orbit"] : undefined;
  const dryRun = args["dry-run"] === true;
  const verify = args.verify === true;
  const force = args.force === true;

  const missing: string[] = [];
  if (!slug) missing.push("--genus");
  if (!id) missing.push("--id");
  if (!label) missing.push("--label");
  if (!source && !sketchfabUid) missing.push("--file");
  if (!specimen) missing.push("--specimen");
  if (!licenceId && !sketchfabUid) missing.push("--licence");
  if (!credit && !sketchfabUid) missing.push("--credit");
  if (!sourceUrl && !sketchfabUid) missing.push("--source-url");
  if (missing.length) fail(`Missing required arguments: ${missing.join(", ")}`);

  const genus = getAllGenera().find((g) => g.post_name === slug);
  if (!genus) fail(`No genus with slug "${slug}" in _data/genus-data.json`);

  // --sketchfab <uid> fills licence, credit and source from the model metadata
  // and streams the source GLB down with SKETCHFAB_TOKEN. Anything passed
  // explicitly still wins, so a curated credit can override the auto text.
  if (sketchfabUid) {
    const meta = await sketchfabModel(sketchfabUid);
    if (!licenceId) {
      const mapped = mapSketchfabLicence(meta.licenceLabel);
      if (!mapped) {
        fail(
          `Sketchfab licence "${meta.licenceLabel || "unknown"}" is not reusable here ` +
            `(NonCommercial or NoDerivatives). Refusing ${meta.pageUrl}`
        );
      }
      licenceId = mapped;
    }
    if (!credit) credit = `${meta.displayName} — Sketchfab (${LICENCES[licenceId!].name})`;
    if (sourceName === "Unknown source") sourceName = `Sketchfab (${meta.username})`;
    if (!sourceUrl) sourceUrl = meta.pageUrl;
    if (!source) source = await sketchfabDownload(sketchfabUid);
    console.log(`  sketchfab ${meta.name} · ${meta.username} · ${meta.licenceLabel}`);
  }

  if (!LICENCES[licenceId!]) {
    fail(`Unknown licence "${licenceId}". Known: ${Object.keys(LICENCES).join(", ")}`);
  }
  if (!REUSABLE_LICENCES.includes(licenceId!)) {
    fail(
      `Licence "${licenceId}" is not reusable here. NonCommercial breaks if the site takes ads; ` +
        `NoDerivatives is broken by decimation. Allowed: ${REUSABLE_LICENCES.join(", ")}`
    );
  }
  if (!ELEMENTS.includes(element)) fail(`--element must be one of: ${ELEMENTS.join(", ")}`);
  if (!SCAN_METHODS.includes(scanMethod)) fail(`--scan-method must be one of: ${SCAN_METHODS.join(", ")}`);

  const index = readIndex();
  const existing = index[slug]?.find((m) => m.id === id);
  if (existing && !force) fail(`"${slug}/${id}" already exists — pass --force to replace it.`);

  console.log(`\n${genus.post_title} · ${label}`);
  console.log(`  source   ${source}`);

  const localFile = /^https?:\/\//.test(source) ? await fetchToTemp(source) : source;
  // GLB inputs (e.g. Smithsonian 3d-api.si.edu) expand to the same triangle
  // soup as STL; node transforms are baked in readGlb. Note GLB is Y-up glTF
  // convention, so pass --rotate-x 0 for those sources (STL scans are Z-up).
  const raw = /\.glb($|\?)/i.test(source) ? await readGlb(localFile) : readStl(fs.readFileSync(localFile));
  const rawBounds = bounds(raw.positions);
  console.log(
    `  raw      ${raw.triangleCount.toLocaleString()} tris · ` +
      `extents ${rawBounds.extents.map((e) => e.toFixed(1)).join(" × ")} (source units)`
  );

  const oriented = normalise(raw.positions, { rotateX, rotateY, rotateZ });
  const welded = weld(oriented, 1e-6);
  console.log(`  welded   ${welded.positions.length / 3} verts`);

  const mesh = await simplify(welded.positions, welded.indices, targetTris);
  console.log(
    `  decimated ${mesh.triangles.toLocaleString()} tris · ${mesh.vertices.toLocaleString()} verts ` +
      `(${((1 - mesh.triangles / raw.triangleCount) * 100).toFixed(0)}% reduction)`
  );

  // Bake occlusion before writing anything: without it the live render is lit
  // uniformly and the specimen reads as a featureless lump of rock.
  const aoStarted = Date.now();
  mesh.ao = computeOcclusion(mesh.positions, mesh.indices, mesh.normals, {
    resolution: Number(args["ao-resolution"] ?? 192),
    radius: args["ao-radius"] ? Number(args["ao-radius"]) : undefined,
    strength: args["ao-strength"] ? Number(args["ao-strength"]) : undefined,
  });
  let aoMin = 1;
  let aoSum = 0;
  for (let i = 0; i < mesh.ao.length; i++) {
    aoSum += mesh.ao[i];
    if (mesh.ao[i] < aoMin) aoMin = mesh.ao[i];
  }
  console.log(
    `  occlusion min ${aoMin.toFixed(2)} · mean ${(aoSum / mesh.ao.length).toFixed(2)} ` +
      `(${((Date.now() - aoStarted) / 1000).toFixed(1)}s)`
  );

  const glbRel = `/models/${slug}/${id}.glb`;
  const posterRel = `/images/models/${slug}/${id}.jpg`;
  const glbPath = path.join(process.cwd(), "public", glbRel);
  const posterPath = path.join(process.cwd(), "public", posterRel);

  if (dryRun) {
    console.log(`\n  (dry run) would write ${glbRel} and ${posterRel}\n`);
    return;
  }

  fs.mkdirSync(path.dirname(glbPath), { recursive: true });
  fs.mkdirSync(path.dirname(posterPath), { recursive: true });

  const sizeBytes = await writeGlb(mesh, glbPath);

  // Render the poster from (an approximation of) the angle the viewer opens
  // on, so the still frame and the first live frame agree. The poster's
  // yaw/pitch rotation is not exactly model-viewer's spherical orbit, so
  // --poster-yaw/--poster-pitch can override it per model when the derived
  // angle reads badly (e.g. a horizontal specimen at azimuth 0).
  const orbit = cameraOrbit?.match(/(-?[\d.]+)deg\s+(-?[\d.]+)deg/);
  const posterYaw = args["poster-yaw"] ? Number(args["poster-yaw"]) : orbit ? Number(orbit[1]) : 35;
  const posterPitch = args["poster-pitch"]
    ? Number(args["poster-pitch"])
    : orbit
      ? Number(orbit[2]) - 90
      : -18;
  const poster = renderPoster(mesh, { width: 1200, height: 800, yaw: posterYaw, pitch: posterPitch });
  await sharp(poster.data, { raw: { width: poster.width, height: poster.height, channels: 3 } })
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(posterPath);

  console.log(`  wrote    ${glbRel} (${(sizeBytes / 1e6).toFixed(2)} MB)`);
  console.log(`  poster   ${posterRel} (yaw ${posterYaw}°, pitch ${posterPitch}°)`);

  const model: FossilModel = {
    id,
    label,
    element,
    specimen,
    file: glbRel,
    poster: posterRel,
    triangles: mesh.triangles,
    vertices: mesh.vertices,
    sizeBytes,
    scanMethod,
    ...(realLengthMm ? { realLengthMm } : {}),
    ...(cameraOrbit ? { cameraOrbit } : {}),
    ...(notes.length ? { notes } : {}),
    licence: LICENCES[licenceId!],
    credit,
    source: { name: sourceName, url: sourceUrl, ...(source !== sourceUrl ? { fileUrl: source } : {}) },
    importedAt: new Date().toISOString().slice(0, 10),
    verified: verify,
  };

  const rows = (index[slug] ?? []).filter((m) => m.id !== id);
  rows.push(model);
  index[slug] = rows.sort((a, b) => a.label.localeCompare(b.label));
  writeIndex(index);

  console.log(
    `  data     _data/fossil-models.json (${slug}: ${rows.length} model${rows.length === 1 ? "" : "s"})\n`
  );

  if (!verify) {
    console.log(
      "  verified: false — check the specimen attribution and the poster, then run\n" +
        `  npm run models:verify -- --genus ${slug} --id ${id}\n`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
