import { activity } from "./routes/activity";
import { browser } from "./routes/browser";
import { chats } from "./routes/chats";
import { computer } from "./routes/computer";
import { debug } from "./routes/debug";
import { decision } from "./routes/decision";
import { devices } from "./routes/devices";
import { dismissals } from "./routes/dismissals";
import { instructions } from "./routes/instructions";
import { memory } from "./routes/memory";
import { message } from "./routes/message";
import { permissions } from "./routes/permissions";
import { printing } from "./routes/printing";
import { runCards } from "./routes/run-cards";

import { session } from "./routes/session";
import { bookmarks } from "./routes/bookmarks";
import { settings } from "./routes/settings";
import { skill } from "./routes/skill";
import { storage } from "./routes/storage";
import { projects } from "./routes/projects";
import { window } from "./routes/window";

export const router = {
  activity,
  browser,
  chats,
  computer,
  debug,
  decision,
  devices,
  dismissals,
  instructions,
  memory,
  message,
  permissions,
  printing,
  runCards,
  session,
  bookmarks,
  settings,
  skill,
  storage,
  projects,
  window,
};

/** The workspace's router, which each window reaches in the workspace's host process. */
export type WorkspaceRouter = typeof router;
