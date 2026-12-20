import fs from "fs";
import path from "path";

/**
 * Curated discovery history for the Specimen Cabinet timeline. Entries are
 * verified against Wikipedia's genus articles (source URL carried per entry)
 * and stored in `_data/genus-history.json`; nothing is generated or inferred.
 */
export interface GenusHistoryEvent {
  year: string;
  title: string;
  body: string;
}

export interface GenusHistory {
  source: string;
  sourceUrl: string;
  events: GenusHistoryEvent[];
}

const HISTORY_PATH = path.join(process.cwd(), "_data", "genus-history.json");

function loadIndex(): Record<string, GenusHistory> {
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"));
    return raw && typeof raw === "object" ? (raw as Record<string, GenusHistory>) : {};
  } catch {
    return {};
  }
}

export function getGenusHistory(slug: string): GenusHistory | undefined {
  const entry = loadIndex()[slug];
  if (!entry || !Array.isArray(entry.events) || entry.events.length === 0) {
    return undefined;
  }
  return {
    source: typeof entry.source === "string" ? entry.source : "Wikipedia",
    sourceUrl: typeof entry.sourceUrl === "string" ? entry.sourceUrl : "",
    events: entry.events.filter(
      (e) =>
        e &&
        typeof e.year === "string" &&
        typeof e.title === "string" &&
        typeof e.body === "string",
    ),
  };
}
