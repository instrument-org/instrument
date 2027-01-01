import { type RPCOutput } from "@/client/rpc/client";

import { showTabCarryView } from "./tab-carry-view";

/**
 * What a window does as a tab's move ends, by a drag let go or from a menu. A
 * window closing goes on showing what it shows until it has gone.
 */
export function settleTabMove(end: RPCOutput["window"]["endTabCarry"]) {
  if (end.kind === "none" || end.kind === "losesTab") {
    showTabCarryView({ kind: "row" });
  }
}
