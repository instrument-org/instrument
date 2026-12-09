import { type RPCOutput } from "@/client/rpc/client";
import { APP_NAME, APP_NAME_SLUG } from "@instrument-org/shared";

export type SkillSource =
  RPCOutput["workspace"]["skill"]["list"][number]["source"];

// A skill we ship reads as one thing whether it came from the bundle or the
// registry, so both collapse to the app's own name.
const PROVIDED_LABEL = APP_NAME;

// Each source names the app or place its skills come from, for a person. The
// folder on disk is shown separately, as secondary detail.
const SOURCE_LABELS: Record<SkillSource, string> = {
  agents: "Agent skills",
  antigravity: "Antigravity",
  [APP_NAME_SLUG]: PROVIDED_LABEL,
  claude: "Claude Code",
  codex: "Codex",
  copilot: "GitHub Copilot",
  cursor: "Cursor",
  folder: "Chat folder",
  gemini: "Gemini",
  goose: "Goose",
  kiro: "Kiro",
  opencode: "OpenCode",
  system: PROVIDED_LABEL,
  windsurf: "Windsurf",
  workspace: "Your workspace",
};

// Skills Instrument itself ships; where they sit on disk is an internal detail.
export function isProvidedSource(source: SkillSource) {
  return source === APP_NAME_SLUG || source === "system";
}

/**
 * Where a skill comes in a list to pick from: the person's own first, then
 * the ones other agents keep, then the ones Instrument ships.
 */
export function skillPickRank(source: SkillSource) {
  if (source === "workspace") {
    return 0;
  }
  return isProvidedSource(source) ? 2 : 1;
}

/**
 * Where a skill sits, for a surface with room for one line of it: the folder
 * on disk, or the app itself for the ones we ship, whose location is an
 * internal detail nobody can act on.
 */
export function skillLocationHint({
  path,
  source,
}: {
  path: string;
  source: SkillSource;
}) {
  return isProvidedSource(source) ? `Built into ${APP_NAME}` : path;
}

/** The app or place a skill comes from, named for a person. */
export function skillSourceLabel(source: SkillSource) {
  return SOURCE_LABELS[source];
}
