/**
 * pending-models.ts
 *
 * List curated 3D models awaiting human verification (the scientific gate) and
 * the genus pages that could take one. Read-only.
 *
 *   npm run models:pending
 */

import fs from "fs";
import path from "path";
import { getAllGenera } from "../lib/genus-data";
import type { FossilModelIndex } from "../lib/fossil-models";

const file = path.join(process.cwd(), "_data", "fossil-models.json");
const index: FossilModelIndex = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file, "utf8"))
  : {};

const genera = new Map(getAllGenera().map((g) => [g.post_name, g.post_title]));
let verified = 0;
let pending = 0;

console.log("\n3D models\n");

for (const rows of Object.values(index)) {
  for (const m of rows) {
    if (m.verified) verified++;
    else pending++;
  }
}

for (const [slug, rows] of Object.entries(index).sort()) {
  console.log(`${genera.get(slug) ?? slug} (${slug})`);
  for (const m of rows) {
    const mark = m.verified ? "✓" : "·";
    console.log(
      `  ${mark} ${m.label.padEnd(22)} ${m.specimen.padEnd(28)} ` +
        `${(m.sizeBytes / 1e6).toFixed(1)} MB · ${m.licence.name}${m.verified ? "" : " · NEEDS VERIFICATION"}`
    );
  }
}

console.log(
  `\n${verified} verified · ${pending} pending · ${Object.keys(index).length} genera with models ` +
    `of ${genera.size}\n`
);

if (pending) {
  console.log("Verify with: npm run models:verify -- --genus <slug> --id <model-id>\n");
}
