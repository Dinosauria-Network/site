/**
 * verify-fossil-model.ts
 *
 * Flip the `verified` flag on a curated 3D model. Only verified models render on
 * genus pages.
 *
 *   npm run models:verify -- --genus aquilops --id omnh-34557-cranium
 *   npm run models:verify -- --genus aquilops --id omnh-34557-cranium --unverify
 */

import fs from "fs";
import path from "path";
import type { FossilModelIndex } from "../lib/fossil-models";

const args = process.argv.slice(2);
function val(flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

const slug = val("--genus");
const id = val("--id");
const unverify = args.includes("--unverify");

if (!slug || !id) {
  console.error("Usage: npm run models:verify -- --genus <slug> --id <model-id> [--unverify]");
  process.exit(1);
}

const file = path.join(process.cwd(), "_data", "fossil-models.json");
const index = JSON.parse(fs.readFileSync(file, "utf8")) as FossilModelIndex;
const model = index[slug]?.find((m) => m.id === id);

if (!model) {
  console.error(`No model "${id}" for genus "${slug}".`);
  process.exit(1);
}

model.verified = !unverify;
fs.writeFileSync(file, JSON.stringify(index, null, 2) + "\n");

console.log(`${unverify ? "Unverified" : "Verified"} ${slug}/${id} — ${model.label} (${model.specimen})`);
if (!unverify) {
  console.log(`  ${model.credit}`);
  console.log(`  ${model.licence.name} — ${model.licence.url}`);
}
