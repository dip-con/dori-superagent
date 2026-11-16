// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/src/boot.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Inspect fork registry and herdr only; findings are informational and unreadable inputs fail.
import { driftCheck, workspaceCheck } from "./boot-checks.ts";
import { finished, monitorCleanup, readMonitorManifests } from "./boot-monitors.ts";
import type { FlowDeps } from "./done-flow.ts";
import { launchFinished } from "./launch-finished.ts";
import { listPanes, type Pane } from "./panes.ts";
import { reconcilePanes } from "./reconcile.ts";
import { type Lane, statusOf } from "./registry.ts";

export type BootDeps = Pick<FlowDeps, "run" | "registry" | "config" | "clock"> & { readonly monitorDirs?: readonly string[] };

/** Recovery inventory only: no hook, registry write, watch stop or pane mutation. */
export const bootCheck = async (deps: BootDeps): Promise<{ readonly exitCode: number; readonly lines: string[] }> => {
  const lines: string[] = [];
  let failed = false;
  let lanes: Lane[] = [];
  try {
    const scanned = await deps.registry.scan();
    lanes = scanned.lanes.sort((a, b) => a.key.localeCompare(b.key));
    for (const path of scanned.unreadable) lines.push(`REGISTRY unreadable ${JSON.stringify(path)}`);
    failed ||= scanned.unreadable.length > 0;
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    failed = true;
    lines.push(`REGISTRY unreadable ${JSON.stringify(deps.registry.dir)}`);
  }
  let panes: Pane[] | null = null;
  try {
    panes = await listPanes(deps.run);
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    failed = true;
    lines.push("PANES unavailable (pane list failed)");
  }
  if (panes) {
    const result = reconcilePanes(lanes, panes);
    const drift = await driftCheck(deps, lanes, panes);
    failed ||= drift.failed;
    const vanished = new Set(drift.gone);
    lines.push(`PANES lead=${deps.config.leadPane || "unconfigured"} leadState=${panes.some((p) => p.pane_id === deps.config.leadPane) ? "live" : "missing"} registeredLive=${result.lanes.filter((l) => l.paneState === "live" && l.status !== "closed").length} vanished=${vanished.size} unregistered=${result.unregistered.length}`);
    for (const lane of lanes) {
      if (vanished.has(lane.key)) lines.push(`VANISHED ${lane.key} pane=${lane.pane ?? "-"} status=${statusOf(lane)}; registry and worktrees preserved; no relaunch${lane.session ? `; restart hint: omo --session ${lane.session}` : ""}`);
      else if (launchFinished(lane) && !panes.some((p) => p.pane_id === lane.pane)) lines.push(`INFO ${lane.key} finished (${statusOf(lane)}); pane/session absent`);
    }
    if (result.unregistered.length) lines.push(`UNREGISTERED ${result.unregistered.join(" ")}`);
    lines.push(...drift.lines);
  }
  lines.push(...workspaceCheck(deps.config, panes));
  const open = lanes.filter((l) => !finished(l));
  lines.push(`OPEN n=${open.length}`);
  for (const lane of open) lines.push(`OPEN ${lane.key} status=${statusOf(lane)} pane=${lane.pane ?? "-"} session=${lane.session ?? "-"} title=${JSON.stringify(lane.title)}`);
  const { manifests, errors } = readMonitorManifests(deps.config.sessionsDir, deps.monitorDirs);
  for (const path of errors) lines.push(`MONITORS unreadable ${JSON.stringify(path)}`);
  failed ||= errors.length > 0;
  const cleanup = monitorCleanup(lanes, manifests);
  const expired = cleanup.filter((m) => m.expiresAt !== undefined && m.expiresAt <= deps.clock.now());
  const running = cleanup.filter((m) => !expired.includes(m));
  lines.push(`MONITORS cleanupCandidates=${running.length} deliveryPaused=${running.filter((m) => m.deliveryPaused).length} expired=${expired.length} (from metadata; liveness unverified)`);
  for (const item of [...running.filter((m) => !m.deliveryPaused), ...running.filter((m) => m.deliveryPaused)]) {
    lines.push(`CLEANUP ${item.lanes.join(",")} match=${item.match.join(",")} ownerSession=${item.sessionId} metadata=${JSON.stringify(item.metadata)}${item.suspended ? " suspended=true" : ""}${item.deliveryPaused ? " deliveryPaused=true" : ""}`);
    lines.push(`STOP in the owner session only: ${item.stop}`);
  }
  for (const item of expired) lines.push(`EXPIRED ${item.lanes.join(",")} ownerSession=${item.sessionId} metadata=${JSON.stringify(item.metadata)} expiresAt=${new Date(item.expiresAt ?? 0).toISOString()}; nothing to stop`);
  lines.push(`BOOT ${failed ? "incomplete" : "checked"} read-only; nothing restarted, written or stopped`);
  return { exitCode: failed ? 1 : 0, lines };
};
