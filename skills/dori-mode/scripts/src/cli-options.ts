import { parseArgs } from "node:util";

export const cliOptions = (rest: string[]) => {
  const flags = parseArgs({
    args: rest,
    allowPositionals: true,
    strict: false,
    options: {
      title: { type: "string" }, brief: { type: "string" }, done: { type: "string" }, thread: { type: "string" },
      model: { type: "string" }, cwd: { type: "string" }, backend: { type: "string" }, pane: { type: "string" }, evidence: { type: "string" },
      reason: { type: "string", multiple: true }, note: { type: "string" }, write: { type: "boolean" }, loop: { type: "string" },
      once: { type: "boolean" }, "no-nudge": { type: "boolean" }, lane: { type: "string", multiple: true },
      to: { type: "string" }, text: { type: "string" }, edit: { type: "string" },
      source: { type: "string" }, reply: { type: "boolean" }, "session-file": { type: "string" },
    },
  });
  const opt = (name: string): string | undefined => {
    const raw = flags.values[name];
    const v = Array.isArray(raw) ? raw.at(-1) : raw;
    return typeof v === "string" ? v.trim() : undefined;
  };
  return { flags, opt };
};
