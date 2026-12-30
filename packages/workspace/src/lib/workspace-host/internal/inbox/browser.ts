import { type StoreId } from "../../../../schemas/store-id";
import { type AgentSession, type BrowserTargetId } from "../../../../types";
import { notePageKept } from "../../../chat/open-tabless-page";
import { notePageDownload } from "../../../chat/page-downloads";
import { notePageFollowedLink } from "../../../chat/page-followed-links";
import {
  notePageRefusedPicker,
  type PagePicker,
} from "../../../chat/page-pickers";
import { notePersonUsedTab } from "../../../chat/person-used-tabs";
import { notePageOpenedTab } from "../../../chat/popup-tabs";
import { type WorkspaceRPCContext } from "../../../../rpc/base";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the in-app browser: tabs the person used or a page opened, downloads, links to apps, and refused pickers. */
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
  /** A page an agent drove followed a link to an app (`notePageFollowedLink`). */
  notePageFollowedLink: ({
    from,
    opened,
    url,
  }: {
    from: BrowserTargetId;
    opened: boolean;
    url: string;
  }) => {
    notePageFollowedLink(from, { opened, url });
  },
  /** A blank page opened for a session is the chat's from its first address (`notePageKept`). */
  notePageKept: (
    { by, tabId }: { by: AgentSession; tabId: StoreId.Tab },
    { services }: WorkspaceRPCContext,
  ) => {
    const { browser, tabHost } = services;
    notePageKept({ browser, by, tabHost, tabId });
  },
  /** A page asked for a window of its own, opened as the tab `tabId` (`notePageOpenedTab`). */
  notePageOpenedTab: (
    opened: Pick<
      Parameters<typeof notePageOpenedTab>[0],
      "by" | "from" | "tabId" | "url"
    >,
    { services }: WorkspaceRPCContext,
  ) => {
    const { browser, tabHost } = services;
    notePageOpenedTab({ ...opened, browser, tabHost });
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
  notePersonUsedTab: (
    {
      keptOpener,
      targetId,
    }: {
      keptOpener?: string;
      targetId: BrowserTargetId;
    },
    { services: { browser, tabHost } }: WorkspaceRPCContext,
  ) => {
    notePersonUsedTab({
      browser,
      openerOf: () => keptOpener,
      page: targetId,
      tabHost,
    });
  },
} satisfies InboxHandlers;
