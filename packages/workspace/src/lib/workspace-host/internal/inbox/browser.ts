import { type BrowserTargetId } from "../../../../types";
import { notePageDownload } from "../../../chat/page-downloads";
import {
  notePageRefusedPicker,
  type PagePicker,
} from "../../../chat/page-pickers";
import { notePersonUsedTab } from "../../../chat/person-used-tabs";
import { notePageOpenedTab } from "../../../chat/popup-tabs";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the in-app browser: tabs the person used or a page opened, downloads, and refused pickers. */
export const browserInbox = {
  /** A download a page an agent drives started or ended (`notePageDownload`). */
  notePageDownload: ({
    from,
    id,
    path,
    state,
  }: {
    from: BrowserTargetId;
    id: string;
    path: string;
    state: Parameters<typeof notePageDownload>[2]["state"];
  }) => {
    notePageDownload(from, id, { path, state });
  },
  /** A page asked for a window of its own, opened as the tab `tabId` (`notePageOpenedTab`). */
  notePageOpenedTab: ({
    from,
    tabId,
    url,
  }: {
    from: BrowserTargetId;
    tabId: string;
    url: string;
  }) => {
    notePageOpenedTab(from, { tabId, url });
  },
  /** A picker the page was refused while an agent drove it (`notePageRefusedPicker`). */
  notePageRefusedPicker: ({
    from,
    picker,
  }: {
    from: BrowserTargetId;
    picker: PagePicker;
  }) => {
    notePageRefusedPicker(from, picker);
  },
  /**
   * The person used the page `targetId` (`notePersonUsedTab`). `keptOpener`
   * is the chat whose agent opened its tab as main kept it when the person
   * used it, absent for a tab not kept yet or the person's own.
   */
  notePersonUsedTab: ({
    keptOpener,
    targetId,
  }: {
    keptOpener?: string;
    targetId: BrowserTargetId;
  }) => {
    notePersonUsedTab(targetId, () => keptOpener);
  },
} satisfies InboxHandlers;
