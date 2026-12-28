import { type StoreId } from "../../../../schemas/store-id";
import { type AgentSession, type BrowserTargetId } from "../../../../types";
import { notePageKept } from "../../../chat/open-tabless-page";
import { notePageDownload } from "../../../chat/page-downloads";
import {
  notePageRefusedPicker,
  type PagePicker,
} from "../../../chat/page-pickers";
import { notePersonUsedTab } from "../../../chat/person-used-tabs";
import { notePageOpenedTab } from "../../../chat/popup-tabs";
import { type WorkspaceRPCContext } from "../../../../rpc/base";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the in-app browser: tabs the person used or a page opened, downloads, and refused pickers. */
export const browserInbox = {
  /** A download a page an agent drives started or ended (`notePageDownload`). */
  notePageDownload: ({
    from,
    id,
    ...download
  }: Parameters<typeof notePageDownload>[2] & {
    from: BrowserTargetId;
    id: string;
  }) => {
    notePageDownload(from, id, download);
  },
  /** A blank page opened for a session is the chat's from its first address (`notePageKept`). */
  notePageKept: (
    { by, tabId }: { by: AgentSession; tabId: StoreId.Tab },
    { services }: WorkspaceRPCContext,
  ) => {
    notePageKept(services.workspace, by, tabId);
  },
  /** A page asked for a window of its own, opened as the tab `tabId` (`notePageOpenedTab`). */
  notePageOpenedTab: (
    {
      from,
      ...opened
    }: Parameters<typeof notePageOpenedTab>[2] & { from: BrowserTargetId },
    { services }: WorkspaceRPCContext,
  ) => {
    notePageOpenedTab(services.workspace, from, opened);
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
