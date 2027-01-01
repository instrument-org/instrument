import { type WorkspaceRouter } from "@instrument-org/workspace/workspace-host-protocol";

import { accountCheck } from "./account-check";
import { actions } from "./actions";
import { activity } from "./activity";
import { personLocation } from "./person-location";
import { appCommands } from "./app-commands";
import { apps } from "./apps";
import { auth } from "./auth";
import { billing } from "./billing";
import { browser } from "./browser";
import { browserExtensions } from "./browser-extensions";
import { browserImport } from "./browser-import";
import { browsingData } from "./browsing-data";
import { captures } from "./captures";
import { tabPictures } from "./tab-pictures";
import { chatLocation } from "./chat-location";
import { claudeAccount } from "./claude-account";
import { debug } from "./debug";
import { dictation } from "./dictation";
import { features } from "./features";
import { feedbackQuestion } from "./feedback-question";
import { files } from "./files";
import { gateway } from "./gateway";
import { history } from "./history";
import { listen } from "./listen";
import { mac } from "./mac";
import { missedRuns } from "./missed-runs";
import { network } from "./network";
import { notices } from "./notices";
import { outsideLinks } from "./outside-links";
import { planSignIn } from "./plan-sign-in";
import { signInLink } from "./sign-in-link";
import { preferences } from "./preferences";
import { problems } from "./problems";
import { providerConfig } from "./provider-config";
import { releases } from "./releases";
import { setup } from "./setup";
import { skillOffers } from "./skill-offers";
import { updates } from "./updates";
import { upgradeIntros } from "./upgrade-intros";
import { user } from "./user";
import { utils } from "./utils";
import { window } from "./window";
import { workspaces } from "./workspaces";

export const router = {
  accountCheck,
  actions,
  activity,
  appCommands,
  personLocation,
  apps,
  auth,
  billing,
  browser,
  browserExtensions,
  browserImport,
  browsingData,
  captures,
  tabPictures,
  chatLocation,
  claudeAccount,
  debug,
  dictation,
  features,
  feedbackQuestion,
  files,
  gateway,
  history,
  listen,
  mac,
  missedRuns,
  network,
  notices,
  outsideLinks,
  planSignIn,
  preferences,
  problems,
  providerConfig,
  releases,
  setup,
  signInLink,
  skillOffers,
  updates,
  upgradeIntros,
  user,
  utils,
  window,
  workspaces,
};

/**
 * Every route a window calls: main's own (`router`), and the workspace's,
 * which the window reaches in the workspace's host process over a port of
 * its own (`routeWorkspaceToHost`).
 */
export type WindowRouter = typeof router & { workspace: WorkspaceRouter };
