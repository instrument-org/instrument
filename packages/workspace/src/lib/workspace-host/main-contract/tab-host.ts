import { type WorkspaceInput } from "../../../machines/workspace";
import { browserTargetOf, type WorkspaceConfig } from "../../../types";
import { tabHostReads } from "../main-state/tab-host";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "./rows";

/** The windows and tabs main keeps: the rows main serves the host, by their place in the config. */
export const tabHostRows = rowTable<WorkspaceConfig>()({
  answerTabAsk: "call",
  guideStepOf: "call",
  tablessPages: { backToNoGroup: "notice", keep: "notice" },
  windowCamera: { capture: "call", masked: "call", pageShows: "call" },
});

/**
 * The windows and tabs main keeps, as the host reaches them through main:
 * the calls and notices over the link, and the reads from the host's copy
 * of main's state (`tabHostReads`). What main has no windows, camera or tab
 * asks for (`FromMain.start`) is left out, as main leaves it out of its own
 * config.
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
  const { canAnswerTabAsks, hasCamera, hasWindow } = main.start;
  return {
    ...(canAnswerTabAsks && { answerTabAsk: rows.answerTabAsk }),
    ...(hasCamera && { windowCamera: rows.windowCamera }),
    ...(hasWindow && {
      chatTabOf: reads.chatTabOf,
      guideStepOf: rows.guideStepOf,
      tablessPages: {
        backToNoGroup: rows.tablessPages.backToNoGroup,
        keep: (page) => {
          rows.tablessPages.keep(page);
          // Kept in the host's copy at once, as main lists it once the
          // notice is applied: a page made just now is its first visit,
          // which goes by the tab's id.
          const { tabs } = main.state.current();
          if (!tabs.tabless.some(({ tabId }) => tabId === page.tabId)) {
            main.state.update({
              tabs: {
                ...tabs,
                tabless: [
                  ...tabs.tabless,
                  {
                    chatId: page.chatId,
                    tabId: page.tabId,
                    targetId: browserTargetOf(page.tabId),
                  },
                ],
              },
            });
          }
        },
        list: reads.tablessPages.list,
      },
      windowForChat: reads.windowForChat,
    }),
  };
}
