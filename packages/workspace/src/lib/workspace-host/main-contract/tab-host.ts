import { type WorkspaceInput } from "../../workspace";
import { browserTargetOf, type TablessPage } from "../../../types";
import { tabHostReads } from "../main-state/tab-host";
import { type FromMain } from "./from-main";
import { type MainState } from "../protocol";

/** `state`'s tabs with `page` last among the pages with no tab; nothing where it is one already. */
function withTablessPage(
  state: MainState,
  page: TablessPage,
): Partial<MainState> {
  const { tabs } = state;
  return tabs.tabless.some(({ tabId }) => tabId === page.tabId)
    ? {}
    : { tabs: { ...tabs, tabless: [...tabs.tabless, page] } };
}

/**
 * The windows and tabs main keeps, as the host reaches them through main:
 * the calls and notices through main's service, and the reads from the
 * host's copy of main's state (`tabHostReads`). A page with no tab the host
 * keeps is listed at once, held over main's pushes until main has applied
 * the notice (`FromMain.hold`). What main has no windows, camera or tab
 * asks for (`FromMain.start`) is left out, as main leaves it out of its own
 * service.
 */
export function tabHostFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "chatTabOf"
  | "guideStepOf"
  | "tablessPages"
  | "tabs"
  | "windowCamera"
  | "windowForChat"
> {
  const rows = main.client.tabHost;
  const reads = tabHostReads(main.state);
  const { canAnswerTabAsks, hasCamera, hasWindow } = main.start;
  return {
    ...(canAnswerTabAsks && { tabs: rows.tabs }),
    ...(hasCamera && { windowCamera: rows.windowCamera }),
    ...(hasWindow && {
      chatTabOf: reads.chatTabOf,
      guideStepOf: rows.guideStepOf,
      tablessPages: {
        keep: (page) => {
          // Listed as main lists it once the notice is applied: a page made
          // just now is its first visit, which goes by the tab's id.
          const kept = {
            chatId: page.chatId,
            tabId: page.tabId,
            targetId: browserTargetOf(page.tabId),
          };
          main.hold(
            (state) => withTablessPage(state, kept),
            rows.tablessPages.keep(page),
          );
        },
        list: reads.tablessPages.list,
      },
      windowForChat: reads.windowForChat,
    }),
  };
}
