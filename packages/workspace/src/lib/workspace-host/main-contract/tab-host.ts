import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet, notServedYetGroup } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The windows and tabs main keeps: the rows main serves the host, by their place in the config (S3-tab-host). */
export const tabHostRows = rowTable<WorkspaceConfig>()({});

/** The windows and tabs main keeps, as the host reaches them through main (S3-tab-host). */
export function tabHostFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  | "answerTabAsk"
  | "chatTabOf"
  | "guideStepOf"
  | "tablessPages"
  | "windowCamera"
  | "windowForChat"
> {
  return {
    answerTabAsk: notServedYet("answerTabAsk"),
    chatTabOf: notServedYet("chatTabOf"),
    guideStepOf: notServedYet("guideStepOf"),
    tablessPages: notServedYetGroup("tablessPages"),
    windowCamera: notServedYetGroup("windowCamera"),
    windowForChat: notServedYet("windowForChat"),
  };
}
