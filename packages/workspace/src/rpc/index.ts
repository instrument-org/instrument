import { activity } from "./routes/activity";
import { apps } from "./routes/apps";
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
import { imageModels, models, videoModels } from "./routes/models";
import { chatgptAccount, grokAccount } from "./routes/plan-accounts";
import { providerConfig } from "./routes/provider-config";
import { permissions } from "./routes/permissions";
import { printing } from "./routes/printing";

import { session } from "./routes/session";
import { bookmarks } from "./routes/bookmarks";
import { settings } from "./routes/settings";
import { skill } from "./routes/skill";
import { storage } from "./routes/storage";
import { projects } from "./routes/projects";
import { window } from "./routes/window";

export const router = {
  activity,
  apps,
  browser,
  chatgptAccount,
  chats,
  computer,
  debug,
  decision,
  devices,
  dismissals,
  grokAccount,
  instructions,
  memory,
  imageModels,
  message,
  models,
  providerConfig,
  permissions,
  printing,
  session,
  bookmarks,
  settings,
  skill,
  storage,
  projects,
  videoModels,
  window,
};

/** The workspace's router, which each window reaches in the workspace's host process. */
export type WorkspaceRouter = typeof router;
