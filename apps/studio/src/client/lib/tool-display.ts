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
