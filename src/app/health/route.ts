import { connection } from "next/server";
import { databaseReachable } from "@/server/db-health";

/**
 * Operational status only: never credentials, configuration, error text or user data.
 * 200 {"status":"ok"} when the app runs and its database answers; 503 {"status":"unavailable"} when it does not,
 * so an uptime monitor that looks only at the status code notices a paused or broken database.
 */
export async function GET() {
  await connection(); // evaluated per request, not prerendered
  const ok = await databaseReachable();
  return Response.json({ status: ok ? "ok" : "unavailable" }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
