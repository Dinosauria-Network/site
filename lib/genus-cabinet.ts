import type { FossilModel } from "./fossil-models";

/**
 * Pure formatting helpers for the genus Specimen Cabinet. They only reshape
 * real `fossil-models.json` fields (no invented measurements or dates).
 */

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

export function plateNumber(index: number): string {
  return `Plate ${ROMAN[index] ?? index + 1}`;
}

/**
 * The cabinet plate shows a skull/cranium when one exists (the most legible
 * scan for the plate), otherwise the first verified model.
 */
export function featuredModel(models: FossilModel[]): FossilModel | undefined {
  if (models.length === 0) return undefined;
  return models.find((m) => m.element === "skull") ?? models[0];
}

export function featuredModelIndex(models: FossilModel[]): number {
  if (models.length === 0) return -1;
  const featured = featuredModel(models);
  const index = models.findIndex((m) => m.id === featured?.id);
  return index < 0 ? 0 : index;
}

/** "Skull (cast)" → "skull cast" for a plate caption; keeps CT/type qualifiers. */
export function captionLabel(label: string): string {
  return label
    .replace(/\s*\((cast|mold|replica)\)/i, " $1")
    .toLowerCase()
    .replace(/\bct\b/g, "CT")
    .trim();
}

/** Strip a trailing parenthetical qualifier for the plate catalogue line. */
export function shortSpecimen(specimen: string): string {
  const trimmed = specimen.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return trimmed || specimen;
}

/** Author/credit portion before the em dash, e.g. "Rigsters — Wikimedia…". */
export function creditAuthor(credit: string): string {
  const [author] = credit.split(/\s+—\s+/);
  return (author || credit).trim();
}

const SCAN_LABELS: Record<string, string> = {
  photogrammetry: "Photogrammetry",
  ct: "CT",
  laser: "Laser scan",
  "structured-light": "Structured-light scan",
};

function photoCount(model: FossilModel): number | undefined {
  for (const note of model.notes ?? []) {
    const match = /(\d+)\s+photos?\b/i.exec(note);
    if (match) return Number(match[1]);
  }
  return undefined;
}

/** Compact technical line: "Photogrammetry: 133 photos, 149,998 triangles". */
export function modelTechnicalLine(model: FossilModel): string {
  const parts: string[] = [];
  const method =
    model.scanMethod && model.scanMethod !== "unknown"
      ? (SCAN_LABELS[model.scanMethod] ?? model.scanMethod)
      : "";
  const photos = photoCount(model);
  if (method && photos) parts.push(`${method}: ${photos} photos`);
  else if (method) parts.push(method);
  else if (photos) parts.push(`${photos} photos`);
  if (model.triangles) parts.push(`${model.triangles.toLocaleString("en-US")} triangles`);
  if (model.realLengthMm) parts.push(`${model.realLengthMm.toLocaleString("en-US")} mm long`);
  return parts.join(", ");
}
