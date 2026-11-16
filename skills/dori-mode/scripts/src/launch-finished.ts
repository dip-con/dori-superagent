// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/src/launch-finished.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Classify fork registry completion statuses without runtime or report journals.
import { type Lane, statusOf } from "./registry.ts";
import type { FlowDeps } from "./done-flow.ts";
import { paneNotFound, PaneReadError, readScreen } from "./panes.ts";

export const launchFinished = (lane: Lane): boolean =>
  ["closed", "done-claimed", "verified-done"].includes(statusOf(lane));

export const launchScreen = async (deps: Pick<FlowDeps, "run" | "registry">, lane: Lane, lines: number): Promise<string | null> => {
  if (!lane.pane) return null;
  try {
    return await readScreen(deps.run, lane.pane, lines);
  } catch (error) {
    if (error instanceof PaneReadError && paneNotFound(error.result) && launchFinished((await deps.registry.read(lane.key)) ?? lane)) return null;
    throw error;
  }
};
