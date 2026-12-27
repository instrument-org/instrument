import { type WorkspaceInput } from "../../workspace";
import { tabHostReads } from "../main-state/tab-host";
import { type FromMain } from "./from-main";

/**
 * The windows and tabs main keeps, as the host reaches them through main:
 * the calls through main's service, and the pages with no tab from the
 * host's copy of main's state (`tabHostReads`). What main has no windows,
 * camera or tab asks for (`FromMain.start`) is left out, as main leaves it
 * out of its own service.
 */
export function tabHostFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  "guideStepOf" | "pages" | "tablessPages" | "tabs" | "windowCamera"
> {
  const rows = main.client.tabHost;
  const { canAnswerTabAsks, hasCamera, hasWindow } = main.start;
  return {
    ...(canAnswerTabAsks && { tabs: rows.tabs }),
    ...(hasCamera && { windowCamera: rows.windowCamera }),
    ...(hasWindow && {
      ...tabHostReads(main.state),
      guideStepOf: rows.guideStepOf,
      pages: rows.pages,
    }),
  };
}
