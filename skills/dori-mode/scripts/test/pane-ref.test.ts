import { expect, test } from "bun:test";

import type { SessionInfo } from "../../../../src/runtime/types.ts";
import { leadSendArgv } from "../src/launch-footer.ts";
import { namesSession, paneRef } from "../src/pane-ref.ts";
import { reconcilePanes } from "../src/reconcile.ts";
import { type Lane, upgradeLane } from "../src/registry.ts";

const lead: SessionInfo = { ref: { runtime: "hc", id: "t15" }, name: "dandori", status: "idle" };
const lane = (pane: string): Lane => ({
  key: "k",
  title: "k",
  thread: "none",
  brief: "b",
  done: "d",
  openedAt: "2026-11-30T00:00:00Z",
  pane,
});

test("an hc terminal is named by its address or by its fixed name; a bare herdr pane stays herdr", () => {
  expect(paneRef("hc:dandori")).toEqual({ runtime: "hc", id: "dandori" });
  expect(paneRef("hc:t15")).toEqual({ runtime: "hc", id: "t15" });
  expect(paneRef("wW:p6")).toEqual({ runtime: "herdr", id: "wW:p6" });
  expect(paneRef("t15")).toBeUndefined();
});

test("leadPane hc:dandori matches the lead terminal after hc renumbers it, and nothing else", () => {
  expect(namesSession("hc:dandori", lead)).toBe(true);
  expect(namesSession("hc:dandori", { ...lead, ref: { runtime: "hc", id: "t2" } })).toBe(true);
  expect(namesSession("t15", lead)).toBe(true);
  expect(namesSession("hc:kakao-x", lead)).toBe(false);
  expect(namesSession("herdr:dandori", lead)).toBe(false);
});

test("a lane record omocat wrote as hc:<name> reads as that hc terminal, not as a herdr pane", () => {
  expect(upgradeLane(lane("hc:kakao-dandoribang")).sessionRef).toEqual({ runtime: "hc", id: "kakao-dandoribang" });
  expect(upgradeLane({ ...lane("w2E:p2"), tab: "w2E:t2" }).sessionRef).toEqual({
    runtime: "herdr",
    id: "w2E:p2",
    container: "w2E:t2",
  });
});

test("the lane footer sends reports to the lead by its name", () => {
  expect(leadSendArgv("hc", "hc:dandori")).toEqual(["hc", "send", "dandori", "--"]);
  expect(leadSendArgv("hc", "t15")).toEqual(["hc", "send", "t15", "--"]);
  expect(leadSendArgv("hc", "wW:p6")).toEqual(["herdr", "pane", "run", "wW:p6"]);
});

test("boot reconcile finds an hc:<name> lane live by its name and does not list it as unregistered", () => {
  const kakao: SessionInfo = { ref: { runtime: "hc", id: "t1g" }, name: "kakao-dandoribang", status: "idle" };
  const r = reconcilePanes([lane("hc:kakao-dandoribang")], [kakao]);
  expect(r.lanes[0]?.paneState).toBe("live");
  expect(r.unregistered).toEqual([]);
});
