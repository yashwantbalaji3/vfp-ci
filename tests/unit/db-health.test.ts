// The health check notices a database that is down, and says nothing about why (docs/121 N4).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));

const URL_ = "https://project-ref-secret.example.test";
const KEY = "sb_publishable_test_key_value";
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", KEY);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function health(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetcher);
  const { GET } = await import("@/app/health/route");
  const res = await GET();
  return { status: res.status, body: await res.text(), cache: res.headers.get("cache-control") };
}

describe("GET /health", () => {
  it("is ok when the database returns rows", async () => {
    expect(await health(answer(200, [{ slug: "boston" }]))).toEqual({ status: 200, body: '{"status":"ok"}', cache: "no-store" });
  });

  it("is ok when the database itself refuses the signed-out read (the owner-only lock)", async () => {
    expect((await health(answer(401, { code: "42501", message: "permission denied for table markets" }))).status).toBe(200);
  });

  const down: [string, ReturnType<typeof vi.fn>][] = [
    ["no connection", vi.fn(async () => { throw new TypeError(`connect ECONNREFUSED ${URL_}`); })],
    ["a timeout", vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); })],
    ["the database API without its database", answer(503, { code: "PGRST001", message: "Could not connect with the database at db.internal:5432 user=authenticator" })],
    ["a paused project's web page", answer(540, "<html>Project paused</html>")],
    ["a refused key", answer(401, { message: "Invalid API key" })],
    ["a success that is not the database's", answer(200, "<html>hello</html>")],
  ];
  it.each(down)("is 503 on %s, and gives no reason, address or key away", async (_name, fetcher) => {
    const r = await health(fetcher);
    expect(r).toEqual({ status: 503, body: '{"status":"unavailable"}', cache: "no-store" });
  });

  it("is 503 when the database address is not configured, without asking anyone", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const f = answer(200, []);
    expect((await health(f)).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("how often the database is asked", () => {
  it("shares one question between calls, asks again after the reuse time, and notices a recovery", async () => {
    const { databaseReachable, PROBE_REUSE_MS } = await import("@/server/db-health");
    const bad = answer(503, { code: "PGRST001" });
    const good = answer(200, []);
    expect(await Promise.all([databaseReachable(1000, bad), databaseReachable(1000, bad), databaseReachable(1000 + PROBE_REUSE_MS - 1, good)])).toEqual([false, false, false]);
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).not.toHaveBeenCalled();
    expect(await databaseReachable(1000 + PROBE_REUSE_MS, good)).toBe(true);
    expect(good).toHaveBeenCalledTimes(1);
  });
});
