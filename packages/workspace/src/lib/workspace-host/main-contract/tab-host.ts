import { type WorkspaceInput } from "../../../machines/workspace";
import {
  browserTargetOf,
  type TablessPage,
  type WorkspaceConfig,
} from "../../../types";
import { type MainState } from "../main-state";
import { tabHostReads } from "../main-state/tab-host";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "../crossing";

/** The windows and tabs main keeps: the rows main serves the host, by their place in the config. */
export const tabHostRows = rowTable<WorkspaceConfig>()({
  answerTabAsk: "call",
  guideStepOf: "call",
  tablessPages: { backToNoGroup: "notice", keep: "notice" },
  windowCamera: { capture: "call", frame: "call", pageShows: "call" },
});

/** How many pages that left the list of pages with no tab the host remembers, for `backToNoGroup`. */
const LEFT_KEPT = 16;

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
 * the calls and notices over the link, and the reads from the host's copy
 * of main's state (`tabHostReads`). A page with no tab the host keeps, or
 * takes back to no group, is listed at once, held over main's pushes until
 * main has applied the notice (`FromMain.hold`). What main has no windows,
 * camera or tab asks for (`FromMain.start`) is left out, as main leaves it
 * out of its own config.
 */
export function tabHostFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "answerTabAsk"
  | "chatTabOf"
  | "guideStepOf"
  | "tablessPages"
  | "windowCamera"
  | "windowForChat"
> {
  const rows = rowsFromMain<WorkspaceConfig, typeof tabHostRows>(
    tabHostRows,
    main.config,
    main.say,
  );
  const reads = tabHostReads(main.state);
  /** The pages with no tab listed last. */
  let listed: readonly TablessPage[] = [];
  /**
   * The pages that left the list lately, oldest first, by tab: the page a
   * show was given a group for is one, until `backToNoGroup` lists it again.
   */
  const left = new Map<string, TablessPage>();
  const list = () => {
    const pages = reads.tablessPages.list();
    for (const page of listed) {
      if (!pages.some(({ tabId }) => tabId === page.tabId)) {
        left.delete(page.tabId);
        left.set(page.tabId, page);
      }
    }
    for (const tabId of left.keys()) {
      if (left.size <= LEFT_KEPT) {
        break;
      }
      left.delete(tabId);
    }
    listed = pages;
    return pages;
  };
  const { canAnswerTabAsks, hasCamera, hasWindow } = main.start;
  return {
    ...(canAnswerTabAsks && { answerTabAsk: rows.answerTabAsk }),
    ...(hasCamera && { windowCamera: rows.windowCamera }),
    ...(hasWindow && {
      chatTabOf: reads.chatTabOf,
      guideStepOf: rows.guideStepOf,
      tablessPages: {
        backToNoGroup: (tabId) => {
          list();
          const page = left.get(tabId);
          const applied = rows.tablessPages.backToNoGroup(tabId);
          if (page !== undefined) {
            main.hold((state) => withTablessPage(state, page), applied);
          }
        },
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
        list,
      },
      windowForChat: reads.windowForChat,
    }),
  };
}
