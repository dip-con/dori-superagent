// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/src/reconcile.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Reconcile fork pane ids directly against herdr panes.
import type { Pane } from "./panes.ts";
import { type Lane, statusOf } from "./registry.ts";

export type PaneState = "live" | "vanished" | "unassigned";

export const reconcilePanes = (lanes: readonly Lane[], panes: readonly Pane[]) => {
  const live = new Set(panes.map((p) => p.pane_id));
  const owned = new Set(lanes.filter((l) => statusOf(l) !== "closed").map((l) => l.pane));
  return {
    lanes: lanes.map((lane): { readonly key: string; readonly status: string; readonly pane: string | null; readonly paneState: PaneState } => ({
      key: lane.key,
      status: statusOf(lane),
      pane: lane.pane ?? null,
      paneState: !lane.pane ? "unassigned" : live.has(lane.pane) ? "live" : "vanished",
    })),
    unregistered: panes.filter((p) => !owned.has(p.pane_id)).map((p) => p.pane_id),
  };
};
