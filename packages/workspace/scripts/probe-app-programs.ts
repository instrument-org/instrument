/**
 * Walks every server the app directory lists as a program inside a Mac app
 * and checks, against the copy installed on this Mac or on a test host, what
 * the entry claims: that an app with that bundle id is installed, that the
 * program is where the entry says, that the developer team the entry names
 * signed it (by the same requirements the app holds it to before starting
 * it), and that it answers an MCP `initialize` on stdio. A vendor's trial
 * copy is enough, so an entry can be checked without buying the app. A
 * report for a person to act on, never a test: it starts the programs.
 *
 * Usage:
 *   pnpm --filter @instrument-org/workspace script:probe-app-programs [--host <ssh host>] [--json] [--only <slug>,<slug>]
 */

import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";

import { getAppCatalog } from "../src/lib/apps/catalog";

const { values } = parseArgs({
  options: {
    host: { type: "string" },
    json: { type: "boolean" },
    only: { type: "string" },
  },
});

/** A value as one word of a bash command line. */
const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

const only = values.only?.split(",");
const listed = getAppCatalog().flatMap((entry) =>
  entry.interfaces.flatMap((surface) =>
    surface.format === "mcp-app" &&
    surface.program !== undefined &&
    surface.bundleId !== undefined &&
    surface.teamId !== undefined &&
    (only === undefined || only.includes(entry.slug))
      ? [
          {
            args: surface.args ?? [],
            bundleId: surface.bundleId,
            program: surface.program,
            slug: entry.slug,
            teamId: surface.teamId,
          },
        ]
      : [],
  ),
);

/**
 * The probe, as a bash script that prints one line per entry: tab-separated
 * `slug, app path, version, program, signature, team, answer`. The two
 * signature requirements are the ones `app-program.ts` checks.
 */
const PROBE = `
INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe-app-programs","version":"0"}}}'
probe() {
  local slug="$1" bundle="$2" team="$3" program="$4"; shift 4
  local app version="" file="missing" signature="-" signer="-" answer="-"
  app=$(/usr/bin/osascript -l JavaScript -e 'ObjC.import("AppKit"); function run(argv) { const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(argv[0]); return url.isNil() ? "" : url.path.js; }' "$bundle" 2>/dev/null </dev/null)
  if [ -z "$app" ]; then
    printf '%s\\tnot installed\\t\\t\\t\\t\\t\\n' "$slug"; return
  fi
  version=$(/usr/bin/defaults read "$app/Contents/Info" CFBundleShortVersionString 2>/dev/null </dev/null)
  if [ -f "$app/$program" ]; then
    file="present"
    signer=$(/usr/bin/codesign -dv "$app/$program" 2>&1 </dev/null | sed -n 's/^TeamIdentifier=//p')
    if /usr/bin/codesign --verify --strict -R="anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \\"$team\\"" "$app/$program" 2>/dev/null </dev/null; then
      signature="developer id"
    elif /usr/bin/codesign --verify --strict -R="anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.9] exists" "$app/$program" 2>/dev/null </dev/null && [ "$signer" = "$team" ]; then
      signature="app store"
    else
      signature="refused"
    fi
    answer=$( { printf '%s\\n' "$INIT"; sleep 8; } | /usr/bin/perl -e 'alarm 12; exec @ARGV' "$app/$program" "$@" 2>/tmp/probe-app-programs.err | head -1 )
    [ -z "$answer" ] && answer="no answer: $(tr '\\n' ' ' </tmp/probe-app-programs.err | cut -c1-300)"
  fi
  printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$slug" "$app" "$version" "$file" "$signature" "$signer" "$answer"
}
${listed
  .map((each) =>
    ["probe", each.slug, each.bundleId, each.teamId, each.program, ...each.args]
      .map(quoted)
      .join(" "),
  )
  .join("\n")}
`;

const ANSWER_CHARS = 300;

const InitializeAnswerSchema = z.object({
  result: z.object({
    serverInfo: z.object({ name: z.string(), version: z.string().optional() }),
  }),
});

/** What the server said of itself in its answer to `initialize`, or the answer as it came. */
function serverIn(answer: string): string {
  try {
    const parsed = InitializeAnswerSchema.safeParse(JSON.parse(answer));
    if (parsed.success) {
      const { name, version = "" } = parsed.data.result.serverInfo;
      return `answers as ${name} ${version}`.trim();
    }
  } catch {
    // Not JSON: what the program wrote instead of an answer.
  }
  return answer.slice(0, ANSWER_CHARS);
}

const run = promisify(execFile);
const script = Buffer.from(PROBE).toString("base64");
// Handed over as an argument and run from a file, so nothing the probe
// starts can read the rest of the script off stdin.
const command = `echo ${script} | /usr/bin/base64 -D > /tmp/probe-app-programs.sh && /bin/bash /tmp/probe-app-programs.sh`;
const { stdout } = values.host
  ? await run("ssh", ["-o", "BatchMode=yes", values.host, command], {
      maxBuffer: 1 << 22,
    })
  : await run("/bin/bash", ["-c", command], { maxBuffer: 1 << 22 });

const rows = stdout
  .trim()
  .split("\n")
  .map((line) => {
    const [
      slug = "",
      app = "",
      version = "",
      program = "",
      signature = "",
      signer = "",
      answer = "",
    ] = line.split("\t");
    const entry = listed.find((each) => each.slug === slug);
    return {
      answer: serverIn(answer),
      app,
      program,
      signature,
      signer,
      slug,
      teamId: entry?.teamId ?? "",
      version,
    };
  });

if (values.json) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  for (const row of rows) {
    console.log(
      row.app === "not installed"
        ? `${row.slug}: not installed`
        : `${row.slug} ${row.version}: program ${row.program}, signature ${row.signature} (signed by ${row.signer}, entry names ${row.teamId}), ${row.answer}`,
    );
  }
}
