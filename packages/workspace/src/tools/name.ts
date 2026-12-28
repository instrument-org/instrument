import { z } from "zod";

export const TOOL_NAMES = {
  askPermission: "ask_permission",
  bash: "bash",
  choose: "choose",
  connectApp: "connect_app",
  editFile: "edit_file",
  generateImage: "generate_image",
  generateVideo: "generate_video",
  loadSkill: "load_skill",
  offerFeedback: "offer_feedback",
  pickFiles: "pick_files",
  readFile: "read_file",
  sendToUser: "send_to_user",
  unavailable: "unavailable",
  webFetch: "web_fetch",
  webSearch: "web_search",
  writeFile: "write_file",
} as const;

export const ToolNameSchema = z.enum([
  TOOL_NAMES.askPermission,
  TOOL_NAMES.bash,
  TOOL_NAMES.choose,
  TOOL_NAMES.connectApp,
  TOOL_NAMES.editFile,
  TOOL_NAMES.generateImage,
  TOOL_NAMES.generateVideo,
  TOOL_NAMES.loadSkill,
  TOOL_NAMES.offerFeedback,
  TOOL_NAMES.pickFiles,
  TOOL_NAMES.readFile,
  TOOL_NAMES.sendToUser,
  TOOL_NAMES.unavailable,
  TOOL_NAMES.webFetch,
  TOOL_NAMES.webSearch,
  TOOL_NAMES.writeFile,
]);
