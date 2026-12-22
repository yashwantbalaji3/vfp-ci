import "server-only";

/**
 * Can the app reach its database right now? (docs/121 N4: the health check used to answer "ok" while the database
 * was paused.) It sends one tiny signed-out read through the database's own API and looks only at WHO answered:
 *  - rows, or the database's own "permission denied" (42501, the owner-only lock of supabase/private-site): Postgres
 *    itself answered, so it is up;
 *  - anything else (no connection, a timeout, a gateway error, a paused project, a wrong key): not healthy.
 * It uses the public key the browser already has, needs no new privilege, and never returns or logs the answer.
 */
const PROBE = "/rest/v1/markets?select=slug&limit=1";
export const PROBE_TIMEOUT_MS = 4_000;
/** One database question per server instance per this time, however often /health is called (free-plan limits). */
export const PROBE_REUSE_MS = 15_000;

export async function probeDatabase(fetcher: typeof fetch = fetch): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return false;
  try {
    const res = await fetcher(new URL(PROBE, url), {
      headers: { apikey: key, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body: unknown = await res.json();
    if (res.ok) return Array.isArray(body);
    return (body as { code?: unknown } | null)?.code === "42501";
  } catch {
    return false;
  }
}

let last: { at: number; result: Promise<boolean> } | null = null;

/** The latest answer, asked again only when it is older than PROBE_REUSE_MS. Callers at the same moment share one. */
export function databaseReachable(now = Date.now(), fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!last || now - last.at >= PROBE_REUSE_MS || now < last.at) last = { at: now, result: probeDatabase(fetcher) };
  return last.result;
}
