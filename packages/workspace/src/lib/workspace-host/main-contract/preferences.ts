import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet, notServedYetGroup } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The person's settings and the Developer flags: the rows main serves the host, by their place in the config (S6-prefs-credentials). */
export const preferencesRows = rowTable<WorkspaceConfig>()({});

/** The person's settings and the Developer flags, as the host reaches them through main (S6-prefs-credentials). */
export function preferencesFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  | "appSettings"
  | "isFeatureOn"
  | "mayKeepHistory"
  | "mayOfferFeedback"
  | "mayScheduleChats"
  | "mayShareActions"
  | "maySuggestNextMessage"
> {
  return {
    appSettings: notServedYetGroup("appSettings"),
    isFeatureOn: notServedYet("isFeatureOn"),
    mayKeepHistory: notServedYet("mayKeepHistory"),
    mayOfferFeedback: notServedYet("mayOfferFeedback"),
    mayScheduleChats: notServedYet("mayScheduleChats"),
    mayShareActions: notServedYet("mayShareActions"),
    maySuggestNextMessage: notServedYet("maySuggestNextMessage"),
  };
}
