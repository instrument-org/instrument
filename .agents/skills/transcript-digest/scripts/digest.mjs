#!/usr/bin/env node
// node digest.mjs <transcript.md | chat records folder> [--session <id>] [--json] [--children]
// Turns an exported transcript into what is worth reading: where the time
// went, which calls failed or repeated, and one line per step with its line
// number, so the Markdown is read at the flagged ranges rather than end to end.
// Given a chat's records folder instead, renders the session first (the
// chat's own, or the one `--session` names).
import fs from "node:fs";
import path from "node:path";

import { exportSession, loadChildren } from "./children.mjs";
import {
  analyze,
  failedCall,
  fmt,
  groupFlags,
  parseTranscript,
  short,
} from "./parse.mjs";

// `--session=<id>` reads as `--session <id>`.
const args = process.argv
  .slice(2)
  .flatMap((a) => (a.startsWith("--session=") ? ["--session", a.slice(10)] : [a]));
const sessionAt = args.indexOf("--session");
const sessionId = sessionAt === -1 ? undefined : args[sessionAt + 1];
const input = args.find(
  (a, i) => !a.startsWith("--") && (sessionAt === -1 || i !== sessionAt + 1),
);
if (!input) {
  console.error(
    "usage: digest.mjs <transcript.md | chat records folder> [--session <id>] [--json] [--children]",
  );
  process.exit(2);
}
if (!fs.existsSync(input)) {
  console.error(`No file or folder at ${input}`);
  process.exit(1);
}
const rendered = fs.statSync(input).isDirectory();
if (sessionId && !rendered) {
  console.error(
    "--session picks a session from a chat's records folder; an exported transcript holds one already.",
  );
  process.exit(2);
}
let file = input;
if (rendered) {
  try {
    file = exportSession(input, sessionId);
  } catch (error) {
    console.error(`Could not export the session: ${error.message}`);
    process.exit(1);
  }
}
const asJson = args.includes("--json");

const main = load(file);
const children = args.includes("--children") ? loadChildren(main) : [];

if (asJson) {
  process.stdout.write(
    JSON.stringify(
      {
        ...(rendered ? { file } : {}),
        ...toJson(main),
        taskStartLine: main.p.taskStartLine,
        duplicates: rendered ? [] : duplicates(file, main.p.meta.sessionId),
        children: children.map((c) => ({
          id: c.id,
          ...(c.p ? { file: c.file, ...toJson(c) } : { missing: c.missing }),
        })),
      },
      null,
      1,
    ) + "\n",
  );
} else {
  // A rendered transcript is the one export of its session in the cache, so
  // it has no others beside it to compare.
  const out = rendered ? [`Transcript at ${file}`, ""] : [];
  const dups = rendered ? [] : duplicates(file, main.p.meta.sessionId);
  if (dups.length)
    out.push(
      `Same session also exported as: ${dups.map((d) => `${d.name} (${d.lines} lines, exported ${d.exportedAt}${d.identical ? ", identical" : ""})`).join("; ")}. This one was exported ${main.p.meta.transcriptGeneratedAt}.`,
      "",
    );
  out.push(...render(main));
  if (args.includes("--children") && children.length === 0)
    out.push("", "No tasks: the chat started none.");
  for (const c of children) {
    out.push(
      "",
      "=".repeat(78),
      `CHILD TASK ${c.id}${c.missing ? ` (not found: ${c.missing})` : `, transcript at ${c.file}`}`,
      "",
    );
    if (c.p) out.push(...render(c));
  }
  console.log(out.join("\n"));
}

function load(f) {
  const p = parseTranscript(f);
  return { p, a: analyze(p) };
}

// Other exports of the same session sitting next to this one (the -2, -3
// files a re-export leaves behind).
function duplicates(f, exportedSession) {
  if (!exportedSession) return [];
  const dir = path.dirname(f);
  const self = fs.readFileSync(f, "utf8");
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".md") && path.join(dir, n) !== path.resolve(f))
    .flatMap((n) => {
      const text = fs.readFileSync(path.join(dir, n), "utf8");
      if (!text.slice(0, 3000).includes(`sessionId: "${exportedSession}"`))
        return [];
      const exportedAt =
        text.slice(0, 3000).match(/transcriptGeneratedAt: "([^"]+)"/)?.[1] ??
        "?";
      return [
        {
          name: n,
          lines: text.split("\n").length,
          exportedAt,
          identical: text === self,
        },
      ];
    });
}

function toJson({ p, a }) {
  return {
    meta: p.meta,
    buckets: a.buckets,
    byTool: a.byTool,
    flags: a.flags,
    steps: a.steps.map((e) => ({
      turn: e.turn,
      step: e.step,
      line: e.line,
      at: new Date(e.at).toISOString(),
      wall: e.wall,
      ttfc: e.ttfc,
      model: e.model,
      tools: e.tools,
      notes: e.notes,
      finishReason: e.meta.finishReason ?? null,
      error: e.error ?? null,
      served: e.meta.served ?? null,
      inputTokens: +e.meta.inputTokens || null,
      calls: e.calls.map((c) => ({
        n: c.n,
        name: c.name,
        explanation: c.args.explanation ?? null,
        label: short(c.label, 300),
        dur: c.dur,
        ran: c.ran,
        incomplete: c.incomplete,
        exit: c.result?.exit ?? null,
        error: failedCall(c),
        chars: c.result?.chars ?? 0,
        line: c.line,
      })),
    })),
  };
}

function render({ p, a }) {
  const m = p.meta;
  const out = [];
  const log = (s = "") => out.push(s);
  const served = [
    ...new Set(a.steps.map((s) => s.meta.served).filter(Boolean)),
  ].join(", ");
  const providers = [
    ...new Set(a.steps.map((s) => s.meta.provider).filter(Boolean)),
  ].join(", ");
  const models = [...new Set((m.modelsUsed ?? []).map((x) => x.modelId))];
  // `startedWithApp` from script:dump-session-transcript, `app` from the
  // app's own export in builds that had one.
  log(
    `# ${m.title}  (${p.lineCount} lines, ${models.join(", ")}${providers ? ` via ${providers}` : ""}${served ? `, served ${served}` : ""}, started on ${m.startedWithApp ?? m.app ?? "?"})`,
  );
  log(
    `${a.steps.length} model steps, ${m.toolCallCount} tool calls, ${m.userMessageCount} user messages. Active ${fmt(m.activeDurationMs)}, model ${fmt(m.aiGenerationDurationMs)}. ${m.usage?.inputTokens ?? "?"} input tokens (${Math.round((100 * (m.usage?.cacheReadTokens ?? 0)) / (m.usage?.inputTokens || 1))}% cache read), ${m.usage?.outputTokens ?? "?"} output.`,
  );
  log(`Chat folder: ${m.chatDir ?? m.taskDir ?? m.source}`);
  if (p.taskStartLine)
    log(
      `Task starts at L${p.taskStartLine}; above it, ${m.inheritedMessageCount ?? "the"} messages of the chat it was started from, left out below.`,
    );
  log();
  log("## Where the time went (inside turns)");
  const tot = Object.values(a.buckets).reduce((x, y) => x + y, 0) || 1;
  for (const [k, v] of Object.entries(a.buckets))
    log(
      `  ${fmt(v).padStart(7)}  ${String(Math.round((100 * v) / tot)).padStart(3)}%  ${k}`,
    );
  if (a.userWait.length)
    log(
      `  Between turns (the user): ${a.userWait.map((w) => `turn ${w.turn} after ${fmt(w.ms)}`).join(", ")}`,
    );
  log();
  log("## By tool");
  for (const [k, v] of Object.entries(a.byTool).sort(
    (x, y) => y[1].ms - x[1].ms,
  ))
    log(
      `  ${k.padEnd(16)} ${String(v.calls).padStart(3)} calls  ${fmt(v.ms).padStart(7)}  ${String(Math.round(v.chars / 1000)).padStart(4)}k chars back${v.fails ? `  ${v.fails} failed` : ""}`,
    );
  log();
  log(`## Flags (${a.flags.length})`);
  if (!a.flags.length) log("  none");
  for (const g of groupFlags(a.flags))
    log(
      g.count > 1
        ? `  [${g.sev}] ${g.count}x ${g.kind}, lines ${g.lines.slice(0, 12).join(", ")}${g.count > 12 ? ", …" : ""}. First: ${g.first}`
        : `  [${g.sev}] L${g.lines[0]}  ${g.first}`,
    );
  log();
  log("## Steps  (L = line in the transcript; wall = until the next step)");
  for (const e of a.timeline) {
    if (e.kind === "user") {
      log(
        `L${e.line}  USER turn ${e.turn} @ ${new Date(e.at).toISOString().slice(11, 19)}: ${short(e.say, 140)}`,
      );
      continue;
    }
    log(
      `L${e.line}  ${e.turn}.${e.step}  wall ${fmt(e.wall)}  ttfc ${fmt(e.ttfc)}  in ${e.meta.inputTokens ?? "?"}  ${e.meta.finishReason ?? ""}`,
    );
    if (e.notes.length > 0) log(`        sent with: ${e.notes.join(", ")} note`);
    if (e.say) log(`        says: ${short(e.say, 160)}`);
    for (const c of e.calls) {
      const r = c.result;
      const st = c.incomplete
        ? `INCOMPLETE ${c.incomplete}`
        : failedCall(c)
          ? `FAIL${r?.exit != null ? " " + r.exit : ""}`
          : "ok";
      log(
        `        #${c.n} ${c.name} ${fmt(c.ran ?? c.dur)} ${st} ${Math.round((r?.chars ?? 0) / 1000)}k: ${short(c.label, 130)}`,
      );
    }
  }
  return out;
}
