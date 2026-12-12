import { describe, it, expect, vi } from "vitest";
import { classifyDinosaur, extractDinosaurProbability } from "../lib/ai/jev-style";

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
