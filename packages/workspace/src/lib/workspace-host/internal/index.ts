import { accounts } from "./accounts";
import { activity } from "./activity";
import { appConnections } from "./app-connections";
import { appSignIns } from "./app-sign-ins";
import { appStore } from "./app-store";
import { apps } from "./apps";
import { browser } from "./browser";
import { chatInfo } from "./chat-info";
import { chats } from "./chats";
import { control } from "./control";
import { debug } from "./debug";
import { events } from "./events";
import { inbox } from "./inbox";
import { models } from "./models";
import { privateChats } from "./private-chats";
import { projects } from "./projects";
import { schedules } from "./schedules";
import { settings } from "./settings";
import { tray } from "./tray";

/**
 * What main asks of the running workspace beyond what a window asks
 * (`workspaceRouter`), which no window may reach: one group per file.
 */
export const hostInternalRouter = {
  accounts,
  activity,
  appConnections,
  appSignIns,
  appStore,
  apps,
  browser,
  chatInfo,
  chats,
  control,
  debug,
  events,
  inbox,
  models,
  privateChats,
  projects,
  schedules,
  settings,
  tray,
};
