import { ChatTextIcon } from "@phosphor-icons/react/ChatText";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { FilePlusIcon } from "@phosphor-icons/react/FilePlus";
import { NotePencilIcon } from "@phosphor-icons/react/NotePencil";
import {
  type ToolName,
  toolWorkingLabel,
} from "@instrument-org/workspace/client";
import { type Icon } from "@phosphor-icons/react";
import { EyeIcon } from "@phosphor-icons/react/Eye";
import { FilmSlateIcon } from "@phosphor-icons/react/FilmSlate";
import { FilesIcon } from "@phosphor-icons/react/Files";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { LockKeyIcon } from "@phosphor-icons/react/LockKey";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { MegaphoneSimpleIcon } from "@phosphor-icons/react/MegaphoneSimple";
import { PlugsConnectedIcon } from "@phosphor-icons/react/PlugsConnected";
import { QuestionIcon } from "@phosphor-icons/react/Question";
import { TerminalIcon } from "@phosphor-icons/react/Terminal";
import { WrenchIcon } from "@phosphor-icons/react/Wrench";

const TOOL_STREAMING_DISPLAY_NAMES_WITH_VALUE: Record<
  ToolName,
  string | undefined
> = {
  ask_permission: toolWorkingLabel("ask_permission"),
  bash: toolWorkingLabel("bash"),
  choose: toolWorkingLabel("choose"),
  connect_app: toolWorkingLabel("connect_app"),
  edit_file: "Editing",
  generate_image: "Generating",
  generate_video: toolWorkingLabel("generate_video"),
  load_skill: "Loading skill",
  offer_feedback: toolWorkingLabel("offer_feedback"),
  pick_files: toolWorkingLabel("pick_files"),
  read_file: "Reading",
  send_to_user: toolWorkingLabel("send_to_user"),
  unavailable: toolWorkingLabel("unavailable"),
  web_fetch: "Reading",
  web_search: "Searching for",
  write_file: "Creating",
};

// Past-tense phrases for the heading generated over a run of calls the agent
// never named. Lower case, because all but the first are read mid-sentence.
// `plural` is omitted where a count says nothing worth the words: how many
// searches went into an answer is not what the reader is deciding on.
const TOOL_SUMMARY_PHRASES: Record<
  ToolName,
  undefined | { plural?: (count: number) => string; singular: string }
> = {
  ask_permission: { singular: "asked for permission" },
  bash: {
    plural: (count) => `ran ${count} commands`,
    singular: "ran a command",
  },
  choose: { singular: "asked a question" },
  connect_app: { singular: "asked to connect an app" },
  edit_file: {
    plural: (count) => `edited ${count} files`,
    singular: "edited a file",
  },
  generate_image: {
    plural: (count) => `generated ${count} images`,
    singular: "generated an image",
  },
  generate_video: {
    plural: (count) => `asked for ${count} videos`,
    singular: "asked for a video",
  },
  load_skill: { singular: "loaded a skill" },
  offer_feedback: { singular: "offered to send feedback" },
  pick_files: { singular: "asked to choose files" },
  read_file: {
    plural: (count) => `read ${count} files`,
    singular: "read a file",
  },
  send_to_user: { singular: "sent a message" },
  unavailable: { singular: "used an unknown tool" },
  web_fetch: {
    plural: (count) => `read ${count} web pages`,
    singular: "read a web page",
  },
  web_search: { singular: "searched the web" },
  write_file: {
    plural: (count) => `created ${count} files`,
    singular: "created a file",
  },
};

export const TOOL_ICONS: Record<ToolName, Icon | undefined> = {
  ask_permission: LockKeyIcon,
  bash: TerminalIcon,
  choose: QuestionIcon,
  connect_app: PlugsConnectedIcon,
  edit_file: NotePencilIcon,
  generate_image: ImageIcon,
  generate_video: FilmSlateIcon,
  load_skill: CubeIcon,
  offer_feedback: MegaphoneSimpleIcon,
  pick_files: FilesIcon,
  read_file: EyeIcon,
  send_to_user: ChatTextIcon,
  unavailable: WrenchIcon,
  web_fetch: GlobeIcon,
  web_search: MagnifyingGlassIcon,
  write_file: FilePlusIcon,
};

export function getToolStreamingLabel(
  toolName: ToolName,
  hasValue = false,
): string {
  return hasValue
    ? (TOOL_STREAMING_DISPLAY_NAMES_WITH_VALUE[toolName] ?? "Processing")
    : toolWorkingLabel(toolName);
}

/**
 * Names a run of calls the agent never gave a heading to: "Read 3 files and ran
 * a command".
 *
 * Counting, not narrating. It says what the run touched and how much of it,
 * which is what a reader deciding whether to open the group needs; what any one
 * call was for is on the row inside. Tools are listed in the order they first
 * appear, so the phrase tracks how the work actually went.
 */
export function summarizeToolRun(toolNames: ToolName[]): string {
  const counts = new Map<ToolName, number>();
  for (const toolName of toolNames) {
    if (TOOL_SUMMARY_PHRASES[toolName]) {
      counts.set(toolName, (counts.get(toolName) ?? 0) + 1);
    }
  }

  const clauses: string[] = [];
  for (const [toolName, count] of counts) {
    const phrase = TOOL_SUMMARY_PHRASES[toolName];
    if (phrase) {
      clauses.push(
        count > 1 && phrase.plural ? phrase.plural(count) : phrase.singular,
      );
    }
  }

  const last = clauses.pop();
  if (last === undefined) {
    return "Worked on it";
  }
  const sentence =
    clauses.length === 0 ? last : `${clauses.join(", ")} and ${last}`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}
