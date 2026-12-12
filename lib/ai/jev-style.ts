/**
 * Jev-Style hosted decision API client
 * (POST https://api.jevstyle.com/v1/systemone — see https://jevstyle.com/api/).
 *
 * The provider documents 429 (shared capacity busy — honour Retry-After) and
 * 5xx (retry with backoff) as retryable, and 401/403/413/422 as terminal.
 * Cloudflare edge errors (e.g. 530 / error 1033 when the tunnel origin is
 * unreachable) also surface as 5xx; the error body is included in the thrown
 * message so an outage is diagnosable from logs alone instead of a bare
 * status code.
 */

export interface JevStyleOptions {
  /** Total attempts including the first try (default 3). */
  maxAttempts?: number;
  /** First backoff delay in ms; doubles per attempt, capped (default 750). */
  baseDelayMs?: number;
  /** Per-attempt abort timeout in ms (default 70s — the API deadline is 60s). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const MAX_DELAY_MS = 30_000;

const retryAfterMs = (res: Response): number | null => {
  const raw = res.headers?.get?.('retry-after');
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, MAX_DELAY_MS);
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.min(Math.max(at - Date.now(), 0), MAX_DELAY_MS);
  return null;
};

/** Compact one-line detail from an error body: JSON {error,message} or raw text. */
const errorDetail = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!flat) return '';
  try {
    const j = JSON.parse(flat);
    const parts = [j?.error, j?.message].filter(Boolean);
    if (parts.length) return parts.join(': ').slice(0, 200);
  } catch { /* not JSON — fall through */ }
  // Cloudflare edge error pages are full HTML; surface just the code
  // (e.g. 1033 tunnel unreachable) instead of dumping markup into logs.
  const cf = text.match(/errorCode"?\s*:\s*(\d+)/) || text.match(/error code:\s*(\d+)/i);
  if (cf) return `cloudflare error ${cf[1]}`;
  const title = text.match(/<title>(.*?)<\/title>/i);
  if (title) return title[1].trim().slice(0, 200);
  return flat;
};

const jevError = (message: string, status?: number) => {
  const e = new Error(message) as Error & { status?: number };
  if (status !== undefined) e.status = status;
  return e;
};

/**
 * Pull the dinosaur probability out of a /v1/systemone response.
 * Handles both documented shapes in use: `answers.dinosaur.noul` (current,
 * numeric or nested) and the legacy `questions.dinosaur.probability`.
 * Returns a clamped 0..1 number, or null when no numeric score is present.
 */
export function extractDinosaurProbability(cls: unknown): number | null {
  const pick = (v: unknown): number | null => {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return pick(o.noul) ?? pick(o.probability) ?? pick(o.prob) ?? pick(o.score) ?? pick(o.yes) ?? pick(o.value);
    }
    return null;
  };
  const get = (v: unknown, key: string): unknown =>
    (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined);
  return pick(get(get(cls, 'answers'), 'dinosaur')) ?? pick(get(get(cls, 'questions'), 'dinosaur'));
}

// Response shape varies by answering model; callers use extractDinosaurProbability.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function classifyDinosaur(content: string, apiKey: string, options: JevStyleOptions = {}): Promise<any> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 3));
  const baseDelayMs = options.baseDelayMs ?? 750;
  const timeoutMs = options.timeoutMs ?? 70_000;
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleepImpl ?? defaultSleep;

  const body = JSON.stringify({
    state: content.slice(0, 4000),
    questions: {
      dinosaur: {
        type: 'noul',
        instructions: 'The research is about dinosaurs, dinosauromorphs, the mesozoic era, or non-avian avialans.',
      },
    },
  });

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch('https://api.jevstyle.com/v1/systemone', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) return await res.json();

      const detail = errorDetail(await res.text().catch(() => ''));
      const err = jevError(`JevStyle error: ${res.status}${detail ? ` ${detail}` : ''}`, res.status);
      lastError = err;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === maxAttempts) throw err;
      // Honour Retry-After only on 429 (provider-documented). Edge errors
      // also send it (Cloudflare 530 sends retry-after: 120) — sleeping that
      // long inside a per-paper retry just stalls the whole pipeline, so
      // 5xx always uses short exponential backoff.
      const delay = res.status === 429 ? retryAfterMs(res) : null;
      await sleep(delay ?? Math.min(baseDelayMs * 2 ** (attempt - 1), MAX_DELAY_MS));
    } catch (e) {
      clearTimeout(timer);
      if (e === lastError) throw e; // terminal HTTP error above
      // Network error / abort timeout — retryable.
      lastError = e;
      if (attempt === maxAttempts) {
        const msg = e instanceof Error ? e.message : String(e);
        throw jevError(`JevStyle error: network failure after ${maxAttempts} attempt(s): ${msg}`);
      }
      await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1), MAX_DELAY_MS));
    }
  }
  throw lastError instanceof Error ? lastError : jevError('JevStyle error: unknown failure');
}
