import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  classifyDinosaur,
  extractDinosaurProbability,
  resetJevStyleCircuit,
  defaultProviders,
  OPENROUTER_JEV_MODEL,
  type JevStyleProvider,
} from "../lib/ai/jev-style";

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const recorder = () => {
  const delays: number[] = [];
  return { delays, sleepImpl: async (ms: number) => { delays.push(ms); } };
};

describe("extractDinosaurProbability", () => {
  it("reads the current answers.dinosaur.noul shape", () => {
    expect(extractDinosaurProbability({ answers: { dinosaur: { noul: 0.83 } } })).toBe(0.83);
  });
  it("reads a nested noul object", () => {
    expect(extractDinosaurProbability({ answers: { dinosaur: { noul: { probability: 0.42 } } } })).toBe(0.42);
  });
  it("reads the legacy questions.dinosaur.probability shape", () => {
    expect(extractDinosaurProbability({ questions: { dinosaur: { probability: 0.17 } } })).toBe(0.17);
  });
  it("clamps out-of-range values into 0..1", () => {
    expect(extractDinosaurProbability({ answers: { dinosaur: { noul: 1.7 } } })).toBe(1);
    expect(extractDinosaurProbability({ answers: { dinosaur: { noul: -0.2 } } })).toBe(0);
  });
  it("returns null when no numeric probability is present", () => {
    expect(extractDinosaurProbability({ answers: { dinosaur: { noul: "high" } } })).toBeNull();
    expect(extractDinosaurProbability({})).toBeNull();
    expect(extractDinosaurProbability(null)).toBeNull();
    expect(extractDinosaurProbability(undefined)).toBeNull();
  });
  it("returns null for a refusal answer", () => {
    expect(extractDinosaurProbability({ answers: { dinosaur: { type: "refusal" } } })).toBeNull();
  });
});

describe("classifyDinosaur retries", () => {
  it("retries 503s with backoff, then returns the parsed body", async () => {
    const { delays, sleepImpl } = recorder();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(503, { error: "inference_unavailable", message: "busy" }))
      .mockResolvedValueOnce(jsonResponse(503, { error: "inference_unavailable", message: "busy" }))
      .mockResolvedValueOnce(jsonResponse(200, { answers: { dinosaur: { noul: 0.5 } } }));
    const result = await classifyDinosaur("a dinosaur paper", "jev_test", { fetchImpl: fetchImpl as unknown as typeof fetch, sleepImpl });
    expect(result.answers.dinosaur.noul).toBe(0.5);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([750, 1500]);
  });

  it("honours Retry-After on 429", async () => {
    const { delays, sleepImpl } = recorder();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(429, { error: "rate_limited" }, { "Retry-After": "2" }))
      .mockResolvedValueOnce(jsonResponse(200, { answers: { dinosaur: { noul: 0.1 } } }));
    await classifyDinosaur("x", "jev_test", { fetchImpl: fetchImpl as unknown as typeof fetch, sleepImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([2000]);
  });

  it("does not retry terminal 401s and surfaces the error detail", async () => {
    const { sleepImpl } = recorder();
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(401, { error: "unauthorized", message: "bad key" }));
    await expect(classifyDinosaur("x", "jev_bad", { fetchImpl: fetchImpl as unknown as typeof fetch, sleepImpl }))
      .rejects.toThrow(/401.*bad key/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("throws with status and body snippet after exhausting 530 retries", async () => {
    const { delays, sleepImpl } = recorder();
    // Cloudflare 530s carry retry-after: 120 — must NOT be honoured on 5xx,
    // only short backoff (750ms), or one paper stalls the pipeline for minutes.
    const fetchImpl = vi.fn().mockImplementation(async () =>
      new Response("error code: 1033", { status: 530, headers: { "Retry-After": "120" } }));
    await expect(classifyDinosaur("x", "jev_test", { fetchImpl: fetchImpl as unknown as typeof fetch, sleepImpl, maxAttempts: 2 }))
      .rejects.toThrow(/530.*1033/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([750]);
  });

  it("summarises Cloudflare HTML error pages as just the error code", async () => {
    const { sleepImpl } = recorder();
    const html = '<!doctype html><html><head><title>Cloudflare Tunnel error</title></head><body>{"errorCode": 1033}</body></html>';
    const fetchImpl = vi.fn().mockImplementation(async () => new Response(html, { status: 530 }));
    await expect(classifyDinosaur("x", "jev_test", { fetchImpl: fetchImpl as unknown as typeof fetch, sleepImpl, maxAttempts: 1 }))
      .rejects.toThrow(/530 cloudflare error 1033/);
  });
});

describe("classifyDinosaur OpenRouter fallback", () => {
  const primary: JevStyleProvider = { name: "JevStyle", url: "https://primary.test/v1/systemone", apiKey: "jev_test" };
  const fallback: JevStyleProvider = { name: "OpenRouter/Jev", url: "https://openrouter.test/api/alpha/decisions", apiKey: "or_test", model: OPENROUTER_JEV_MODEL };

  beforeEach(() => { resetJevStyleCircuit(); });
  afterEach(() => { delete process.env.OPENROUTER_API_KEY; delete process.env.OPENROUTER_DECISIONS_MODEL; });

  // Route by URL: primary always 530 (fresh Response per call — bodies are
  // single-read), fallback answers like the real OpenRouter Decisions API.
  const routedFetch = (fallbackStatus = 200) => vi.fn(async (input: unknown, init?: { body?: unknown }) => {
    const url = String(input);
    if (url === primary.url) return new Response("error code: 1033", { status: 530 });
    expect(String(init?.body ?? "")).toContain(OPENROUTER_JEV_MODEL);
    if (fallbackStatus !== 200) return jsonResponse(fallbackStatus, { error: "upstream_failed", message: "boom" });
    return jsonResponse(200, {
      provider: "TypeSafe",
      model: "typesafe/jev-1.14-20261014",
      answers: { dinosaur: { type: "noul", noul: 0.9 } },
    });
  });

  it("falls back to OpenRouter after the primary exhausts its retries", async () => {
    const { sleepImpl } = recorder();
    const fetchImpl = routedFetch();
    const result = await classifyDinosaur("a dinosaur paper", "jev_test", {
      providers: [primary, fallback],
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl,
      maxAttempts: 2,
    });
    expect(result.answers.dinosaur.noul).toBe(0.9);
    expect(result.provider).toBe("TypeSafe");
    expect(result.model).toBe("typesafe/jev-1.14-20261014");
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u === primary.url)).toHaveLength(2);
    expect(urls.filter((u) => u === fallback.url)).toHaveLength(1);
  });

  it("skips the down primary on subsequent calls in the same process (circuit-breaker)", async () => {
    const { sleepImpl } = recorder();
    const fetchImpl = routedFetch();
    const opts = {
      providers: [primary, fallback],
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl,
      maxAttempts: 1,
    };
    await classifyDinosaur("first", "jev_test", opts);
    await classifyDinosaur("second", "jev_test", opts);
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    // Primary probed once total, fallback answers both calls.
    expect(urls.filter((u) => u === primary.url)).toHaveLength(1);
    expect(urls.filter((u) => u === fallback.url)).toHaveLength(2);
  });

  it("surfaces both providers' errors when primary and fallback both fail", async () => {
    const { sleepImpl } = recorder();
    const fetchImpl = routedFetch(503);
    await expect(classifyDinosaur("x", "jev_test", {
      providers: [primary, fallback],
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl,
      maxAttempts: 1,
    })).rejects.toThrow(/JevStyle error: 530 cloudflare error 1033 \| OpenRouter\/Jev error: 503/);
  });

  it("tags a primary response with its provider name for provenance", async () => {
    const { sleepImpl } = recorder();
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { answers: { dinosaur: { noul: 0.2 } } }));
    const result = await classifyDinosaur("x", "jev_test", { fetchImpl: fetchImpl as unknown as typeof fetch, sleepImpl });
    expect(result.provider).toBe("JevStyle");
  });

  it("defaultProviders adds the OpenRouter fallback only with a key and no injected fetch", () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(defaultProviders("jev_test")).toHaveLength(1);

    process.env.OPENROUTER_API_KEY = "or_test";
    const chain = defaultProviders("jev_test");
    expect(chain).toHaveLength(2);
    expect(chain[1].model).toBe(OPENROUTER_JEV_MODEL);
    expect(chain[1].url).toContain("openrouter.ai");

    // An injected transport (tests) must never silently gain the live fallback.
    const injected = vi.fn() as unknown as typeof fetch;
    expect(defaultProviders("jev_test", { fetchImpl: injected })).toHaveLength(1);
  });
});
