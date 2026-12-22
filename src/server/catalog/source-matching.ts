import "server-only";
import { cache } from "react";
import { sourceMatchingStateSchema } from "@/contracts/source-matching";
import { rpc } from "@/server/social";

/**
 * The automatic source-matching policy, its validation samples and holds (migration 20261129000200). Founder only:
 * the database refuses anyone else. Read-only.
 */
export const getSourceMatchingState = cache(() => rpc("source_matching_state", {}, sourceMatchingStateSchema).catch(() => null));
