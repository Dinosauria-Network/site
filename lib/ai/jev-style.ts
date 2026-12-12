/**
 * Decision-API client for the dinosaur probability question.
 *
 * Providers (all speak the same System One schema — `state` + typed
 * `questions` in, `answers.<id>.noul` out — because Jev-Style's hosted API
 * clones TypeSafe's):
 *
 *   1. Jev-Style hosted API — POST https://api.jevstyle.com/v1/systemone
 *      (free, best-effort; a single-maintainer Cloudflare tunnel — when it
 *      is down every path returns 530 / error 1033 at the edge).
 *   2. OpenRouter Decisions API — POST https://openrouter.ai/api/alpha/decisions
 *      with model `typesafe/jev-1.14` (TypeSafe's own Jev, the model
 *      Jev-Style's models were distilled from). Used ONLY as a fallback when
 *      the primary exhausts its retries, and only when OPENROUTER_API_KEY is
 *      set. Cost at our volume is ~$0.00002/paper (~$0.06/month).
 *
 * Both providers document 429 (honour Retry-After) and 5xx (retry with
 * backoff) as retryable, and 4xx as terminal. Error bodies are included in
 * thrown messages so an outage is diagnosable from logs alone.
 *
 * Fallback behaviour within one process: once the primary has failed
 * outright and a fallback exists, the primary is skipped for the rest of
 * the process (circuit-breaker) — probing a dead tunnel on every paper
 * during a 250-paper backlog drain would waste minutes. The next process
 * (next script run / workflow step) probes the primary again. The answering
 * provider/model is attached to the returned body (`provider`, `model`)
 * so callers can record score provenance in paper metadata.
 */

export interface JevStyleProvider {
  name: string;
  url: string;
  apiKey: string;
  /** Sent as the body's `model` field when set (OpenRouter requires it). */
  model?: string;
}

export interface JevStyleOptions {
  /** Total attempts per provider including the first try (default 3). */
  maxAttempts?: number;
  /** First backoff delay in ms; doubles per attempt, capped (default 750). */
  baseDelayMs?: number;
  /** Per-attempt abort timeout in ms (default 70s — API deadline is 60s). */
  timeoutMs?: number;
  /**
   * Explicit provider chain. Defaults to [Jev-Style, OpenRouter-if-key-set].
   * Supplying a custom `fetchImpl` suppresses the env-based OpenRouter
   * fallback (injected transports are for tests/callers controlling the wire).
   */
  providers?: JevStyleProvider[];
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export const JEVSTYLE_URL = 'https://api.jevstyle.com/v1/systemone';
export const OPENROUTER_DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';
export const OPENROUTER_JEV_MODEL = 'typesafe/jev-1.14';

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const MAX_DELAY_MS = 30_000;

// In-process circuit-breaker: set when the primary provider fails outright
// while a fallback exists; subsequent calls in this process go straight to
// the fallback. Reset by process exit (each script/workflow step is one).
let primaryDown = false;
export const resetJevStyleCircuit = () => { primaryDown = false; };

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
    const errText = typeof j?.error === 'string' ? j.error : j?.error?.message;
    const parts = [errText, j?.message].filter(Boolean);
    if (parts.length) return [...new Set(parts)].join(': ').slice(0, 200);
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
 * Pull the dinosaur probability out of a decision response.
 * Handles `answers.dinosaur.noul` (current, numeric or nested) and the
 * legacy `questions.dinosaur.probability`. A `{"type":"refusal"}` answer
 * yields null. Returns a clamped 0..1 number, or null when absent.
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

/** Default provider chain: Jev-Style primary, OpenRouter Jev fallback if keyed. */
export function defaultProviders(apiKey: string, options: JevStyleOptions = {}): JevStyleProvider[] {
  const providers: JevStyleProvider[] = [{ name: 'JevStyle', url: JEVSTYLE_URL, apiKey }];
  const orKey = process.env.OPENROUTER_API_KEY;
  if (orKey && !options.fetchImpl) {
    providers.push({
      name: 'OpenRouter/Jev',
      url: OPENROUTER_DECISIONS_URL,
      apiKey: orKey,
      model: process.env.OPENROUTER_DECISIONS_MODEL || OPENROUTER_JEV_MODEL,
    });
  }
  return providers;
}

interface AttemptSettings {
  maxAttempts: number;
  baseDelayMs: number;
  timeoutMs: number;
  doFetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/** One provider, with retries. Throws a provider-prefixed error on failure. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const attemptProvider = async (provider: JevStyleProvider, content: string, s: AttemptSettings): Promise<any> => {
  const body = JSON.stringify({
    ...(provider.model ? { model: provider.model } : {}),
    state: content.slice(0, 4000),
    questions: {
      dinosaur: {
        type: 'noul',
        instructions: 'The research is about dinosaurs, dinosauromorphs, the mesozoic era, or non-avian avialans.',
      },
    },
  });

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= s.maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), s.timeoutMs);
    try {
      const res = await s.doFetch(provider.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${provider.apiKey}`, 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        // Provenance for caller-side metadata/logs (OpenRouter already
        // returns `provider` + versioned `model` in the body).
        if (json && typeof json === 'object' && !('provider' in json)) json.provider = provider.name;
        return json;
      }

      const detail = errorDetail(await res.text().catch(() => ''));
      const err = jevError(`${provider.name} error: ${res.status}${detail ? ` ${detail}` : ''}`, res.status);
      lastError = err;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === s.maxAttempts) throw err;
      // Honour Retry-After only on 429 (provider-documented). Edge errors
      // also send it (Cloudflare 530 sends retry-after: 120) — sleeping that
      // long inside a per-paper retry just stalls the pipeline, so 5xx
      // always uses short exponential backoff.
      const delay = res.status === 429 ? retryAfterMs(res) : null;
      await s.sleep(delay ?? Math.min(s.baseDelayMs * 2 ** (attempt - 1), MAX_DELAY_MS));
    } catch (e) {
      clearTimeout(timer);
      if (e === lastError) throw e; // terminal HTTP error above
      // Network error / abort timeout — retryable.
      lastError = e;
      if (attempt === s.maxAttempts) {
        const msg = e instanceof Error ? e.message : String(e);
        throw jevError(`${provider.name} error: network failure after ${s.maxAttempts} attempt(s): ${msg}`);
      }
      await s.sleep(Math.min(s.baseDelayMs * 2 ** (attempt - 1), MAX_DELAY_MS));
    }
  }
  throw lastError instanceof Error ? lastError : jevError(`${provider.name} error: unknown failure`);
};

// Response shape varies by answering model; callers use extractDinosaurProbability.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function classifyDinosaur(content: string, apiKey: string, options: JevStyleOptions = {}): Promise<any> {
  const settings: AttemptSettings = {
    maxAttempts: Math.max(1, Math.floor(options.maxAttempts ?? 3)),
    baseDelayMs: options.baseDelayMs ?? 750,
    timeoutMs: options.timeoutMs ?? 70_000,
    doFetch: options.fetchImpl ?? fetch,
    sleep: options.sleepImpl ?? defaultSleep,
  };
  const providers = options.providers ?? defaultProviders(apiKey, options);
  if (!providers.length) throw jevError('JevStyle error: no providers configured');

  const errors: string[] = [];
  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    // Circuit-breaker: with a fallback available, don't re-probe a primary
    // that already failed outright in this process.
    if (i === 0 && primaryDown && providers.length > 1) continue;
    try {
      return await attemptProvider(provider, content, settings);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(msg);
      if (i === 0 && providers.length > 1) {
        primaryDown = true;
        console.warn(`  WARN ${provider.name} unavailable (${msg}) — falling back to ${providers[1].name} for this run`);
      }
    }
  }
  throw jevError(errors.join(' | '));
}
