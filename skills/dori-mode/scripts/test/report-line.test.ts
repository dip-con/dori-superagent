import { expect, test } from "bun:test";

import { anchoredReportLine } from "../src/report-line.ts";

test("template shapes from #29 are not reports; the emitted report still wins", () => {
  const emitted = "[REPORT] demo-lane | milestone | checks passed";
  const screen = [
    emitted,
    'echo "[REPORT] demo-lane | milestone | $message"',
    'printf "[REPORT] demo-lane | milestone | %s\\n" "$msg"',
    "[REPORT] demo-lane | milestone | $message",
    "[REPORT] demo-lane | done | %s",
    "[REPORT] demo-lane | milestone | ${message}",
  ].join("\n");
  expect(anchoredReportLine(screen, "demo-lane")).toBe(emitted);
  expect(anchoredReportLine("[REPORT] demo-lane | milestone | $message", "demo-lane")).toBeNull();
  expect(anchoredReportLine("[REPORT] demo-lane | done | %s", "demo-lane")).toBeNull();
  expect(anchoredReportLine("[REPORT] demo-lane | milestone | set $HOME in docs", "demo-lane")).toBe(
    "[REPORT] demo-lane | milestone | set $HOME in docs",
  );
  expect(anchoredReportLine("[REPORT] demo-lane | done | 100% of checks green", "demo-lane")).toBe(
    "[REPORT] demo-lane | done | 100% of checks green",
  );
});

test("a [REPORT] that is a whole quoted argv element is a report; prose quoting the grammar and templates are not", () => {
  // Given the argv row a lane's own pane shows after sending its report the documented way.
  const argv = '["herdr", "pane", "run", "lead:p1", "[REPORT] demo-lane | milestone | tests pass, PR opened"]';
  // When it is parsed alone, or in single quotes inside a call; then the element is the report.
  expect(anchoredReportLine(argv, "demo-lane")).toBe("[REPORT] demo-lane | milestone | tests pass, PR opened");
  expect(
    anchoredReportLine(
      "Bun.spawn(['herdr', 'pane', 'run', 'lead:p1', '[REPORT] demo-lane | done | merged as abc123'])",
      "demo-lane",
    ),
  ).toBe("[REPORT] demo-lane | done | merged as abc123");
  // Then prose that quotes the grammar mid-sentence, and #29 templates inside argv, are still dropped.
  for (const row of [
    'Send "[REPORT] demo-lane | milestone | tests pass" to the lead pane',
    'echo "[REPORT] demo-lane | milestone | tests pass"',
    'Example from the docs: run, "[REPORT] demo-lane | milestone | all tests green", then wait.',
    '["herdr", "pane", "run", lead, "[REPORT] demo-lane | milestone | unquoted element before it"]',
    '["[REPORT] demo-lane | milestone | report not last", "herdr"]',
    '["herdr", "pane", "run", "lead:p1", "[REPORT] demo-lane | milestone | $message"]',
    '["herdr", "pane", "run", "lead:p1", "[REPORT] demo-lane | milestone | %s"]',
    '["herdr", "pane", "run", "lead:p1", "[REPORT] demo-lane | milestone | ${text}"]',
  ])
    expect(anchoredReportLine(row, "demo-lane")).toBeNull();
  // And the argv report stays the latest one when an instruction follows it.
  expect(
    anchoredReportLine(`${argv}\nSend "[REPORT] demo-lane | milestone | next step" to the lead`, "demo-lane"),
  ).toBe("[REPORT] demo-lane | milestone | tests pass, PR opened");
});

test("the screen grammar reads the same kinds as dori report --kind, halted and question included", () => {
  for (const kind of ["milestone", "blocker", "halted", "question", "done"]) {
    expect(anchoredReportLine(`[REPORT] demo-lane | ${kind} | owner said stop`, "demo-lane")).toBe(
      `[REPORT] demo-lane | ${kind} | owner said stop`,
    );
  }
});

test("a quoted placeholder is a template, but a placeholder after a later pipe is real report text", () => {
  expect(anchoredReportLine('[REPORT] demo-lane | milestone | "$text"', "demo-lane")).toBeNull();
  expect(anchoredReportLine("[REPORT] demo-lane | milestone | `<what>`", "demo-lane")).toBeNull();
  expect(anchoredReportLine("[REPORT] demo-lane | milestone | deployed api | %s", "demo-lane")).toBe(
    "[REPORT] demo-lane | milestone | deployed api | %s",
  );
});

// A lane with omo's question-tool request pending (senpi RpcQuestionUiRequest); its 30-min-old milestone invites a nudge.
