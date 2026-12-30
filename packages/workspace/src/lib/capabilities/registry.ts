import { generateImageCapability } from "../../tools/generate-image";
import { webFetchCapability } from "../../tools/web-fetch";
import { webSearchCapability } from "../../tools/web-search";
import {
  appsCall,
  appsList,
  appsRead,
  appsRequest,
  appsResources,
  appsTools,
} from "./apps";
import {
  appsAccount,
  appsSite,
  appsCatalog,
  appsDisconnect,
  appsGuide,
  appsIcon,
  appsNew,
  appsRename,
  appsSetup,
  appsTest,
} from "./apps-setup";
import { activityList } from "./activity";
import { locationGet } from "./location";
import {
  mapsOrder,
  mapsPicture,
  mapsPlace,
  mapsRoute,
  mapsSearch,
  mapsStreet,
  mapsTimes,
} from "./maps";
import {
  bookmarksAdd,
  bookmarksAddress,
  bookmarksList,
  bookmarksMove,
  bookmarksNewFolder,
  bookmarksRemove,
  bookmarksRename,
} from "./bookmarks";
import { browserRun } from "./browser";
import {
  chatsArchive,
  chatsHistory,
  chatsList,
  chatsMarkRead,
  chatsMarkUnread,
  chatsProject,
  chatsRename,
  chatsStar,
  chatsStop,
  chatsUnarchive,
  chatsUnstar,
} from "./chats";
import { chatsNew } from "./chats-new";
import { chatsSend } from "./chats-send";
import { chatsSchedule } from "./chats-schedule";
import { computersList } from "./computers";
import { type Capability } from "./define";
import { memoryForget, memoryList, memorySave, memoryShow } from "./memory";
import { picturesSort } from "./pictures";
import {
  printersJobs,
  printersList,
  printersPreview,
  printersPrint,
  printersShow,
} from "./printers";
import { messageDone } from "./message";
import { questionWithdraw } from "./question";
import {
  projectsAddFolder,
  projectsCreate,
  projectsIcons,
  projectsInstructions,
  projectsList,
  projectsRemoveFolder,
  projectsRetire,
  projectsSet,
  projectsUnretire,
} from "./projects";
import { settingsGet, settingsList, settingsSet } from "./settings";
import { taskNew } from "./task/fork";
import { taskList } from "./task/list";
import { taskLog } from "./task/log";
import { taskSend } from "./task/send";
import { taskStop } from "./task/stop";
import {
  windowBack,
  windowClose,
  windowForward,
  windowGroup,
  windowHistory,
  windowJoin,
  windowList,
  windowLook,
  windowMove,
  windowName,
  windowProject,
  windowNew,
  windowPin,
  windowPlace,
  windowRead,
  windowRestore,
  windowSites,
  windowUnpin,
  windowWait,
  windowShow,
} from "./window";

/**
 * Every capability a command or a script calls, each defined once, in the
 * order each command's usage lists them. The ones
 * the model calls as tools are in `tools/all.ts`, built from the same
 * definitions; a capability with both surfaces is in both.
 */
export const CAPABILITIES: readonly Capability[] = [
  activityList,
  // In the order `instrument app help` lists them: setting an app up, using
  // it, then its guide, icon, name and account.
  appsCatalog,
  appsNew,
  appsTest,
  appsList,
  appsTools,
  appsCall,
  appsResources,
  appsRead,
  appsRequest,
  appsGuide,
  appsSetup,
  appsIcon,
  appsRename,
  appsAccount,
  appsSite,
  appsDisconnect,
  bookmarksList,
  bookmarksAdd,
  bookmarksMove,
  bookmarksRename,
  bookmarksAddress,
  bookmarksNewFolder,
  bookmarksRemove,
  browserRun,
  chatsList,
  chatsHistory,
  chatsNew,
  chatsSend,
  chatsRename,
  chatsArchive,
  chatsUnarchive,
  chatsStar,
  chatsUnstar,
  chatsProject,
  chatsMarkRead,
  chatsMarkUnread,
  chatsStop,
  chatsSchedule,
  generateImageCapability,
  locationGet,
  mapsSearch,
  mapsPlace,
  mapsRoute,
  mapsTimes,
  mapsOrder,
  mapsPicture,
  mapsStreet,
  picturesSort,
  memoryList,
  memorySave,
  memoryShow,
  memoryForget,
  printersList,
  computersList,
  printersShow,
  printersPreview,
  printersPrint,
  printersJobs,
  messageDone,
  questionWithdraw,
  projectsList,
  projectsCreate,
  projectsSet,
  projectsAddFolder,
  projectsRemoveFolder,
  projectsInstructions,
  projectsIcons,
  projectsRetire,
  projectsUnretire,
  settingsList,
  settingsGet,
  settingsSet,
  taskNew,
  taskSend,
  taskStop,
  taskList,
  taskLog,
  webFetchCapability,
  webSearchCapability,
  windowList,
  windowShow,
  windowRead,
  windowLook,
  windowClose,
  windowBack,
  windowForward,
  windowGroup,
  windowMove,
  windowNew,
  windowName,
  windowProject,
  windowPin,
  windowUnpin,
  windowPlace,
  windowHistory,
  windowSites,
  windowJoin,
  windowRestore,
  windowWait,
];
