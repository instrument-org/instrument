import type { WindowAction } from "@/client/lib/actions";
import type { DraftsBridge } from "@/shared/drafts";
import type { BookmarksBridge } from "@/shared/bookmarks";
import type { GuestStateMessage } from "@/shared/guest-state";
import type { BootMark } from "@/shared/constants";
import type { KeptFile, KeptSnapshot } from "@/shared/kept-state";
import type { MenuLinkRow } from "@/shared/link-menu";
import type { SetupState } from "@/shared/setup";
import type { UnsavedFiles } from "@/shared/unsaved-files";
import type {
  AgentTabAnswer,
  AgentTabTold,
} from "@/shared/window/agent-tab-ask";
import type { ElectronAPI } from "@electron-toolkit/preload";
import type { CaptureContext } from "@instrument-org/shared";
import type { SerializedError } from "@instrument-org/shared/exceptions";

declare module "*.md" {
  const content: string;
  export default content;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      // The extensions' action buttons for the session `partition` names,
      // an element the preload defines (`electron-chrome-extensions`).
      "browser-action-list": DetailedHTMLProps<
        HTMLAttributes<HTMLElement>,
        HTMLElement
      > & { alignment?: string; partition?: string; tab?: number };
    }
  }
}

declare global {
  interface Window {
    // The extensions' buttons' bridge the preload exposes
    // (`electron-chrome-extensions/browser-action`), for a press with no
    // button in sight. Absent outside Electron.
    browserAction?: {
      activate: (
        partition: string,
        details: {
          anchorRect: { height: number; width: number; x: number; y: number };
          eventType: "click";
          extensionId: string;
          tabId: number;
        },
      ) => Promise<void>;
    };
    api: {
      // Main's bookmarks (`client/bookmarks/store.ts`): every one as the
      // window loaded, ops sent back, and every change from anywhere. Absent
      // outside Electron.
      bookmarks?: BookmarksBridge;
      // Tells the main process the window reached a point of its launch,
      // for the boot log. Absent outside Electron.
      bootMark?: (mark: BootMark) => void;
      // Hands a captured exception to the main process, which keeps it as an
      // event and answers how a report names it. Absent outside Electron.
      captureException?: (payload: {
        context?: CaptureContext;
        error: SerializedError;
      }) => Promise<{ fingerprint: string; id: string } | null>;
      // What an agent asks of the window's tabs, as main tells it, and the
      // window's answers (`shared/window/agent-tab-ask.ts`). Absent outside
      // Electron.
      agentTabs?: {
        answer: (id: string, answer: AgentTabAnswer) => void;
        onTold: (listener: (told: AgentTabTold) => void) => () => void;
      };
      // Tells the main process whether a code editor holds the keyboard, so
      // the window's chords that are also the editor's keys reach it first.
      // Absent outside Electron.
      codeEditorFocus?: (focused: boolean) => void;
      // The rows a link's surface offers in the window's native menu, sent
      // as a right click goes down, which the menu main
      // builds for it next takes. Absent outside Electron.
      menuLinkRows?: (rows: MenuLinkRow[]) => void;
      // Says a right click is over the words of a reply, sent the same way,
      // so the menu has Listen from Here. Absent outside Electron.
      menuListen?: () => void;
      getFilePath: (file: File) => string;
      // The drafts main owns (`shared/drafts.ts`, `client/drafts/store.ts`):
      // every draft as the window loaded, ops sent back, and every change
      // main makes. Absent outside Electron.
      drafts?: DraftsBridge;
      // Where the user's home directory is, for shortening displayed paths.
      // Fixed for the life of the process, so the preload hands it over once
      // rather than the renderer asking per path.
      homeDir: string;
      // What the window's page is zoomed by. Absent outside Electron.
      pageZoom?: () => number;
      // Where setup was as the window loaded, for its first render; the
      // window follows `setup.live.state` from there. Null where the read
      // failed, absent outside Electron.
      initialSetupState?: null | SetupState;
      // What the windows keep across launches (`client/lib/kept-state.ts`):
      // every key as the window loaded, writes back to the main process, and
      // the writes other windows make. Absent outside Electron.
      keptState?: {
        // One change asked of the tabs, which the main process owns and
        // applies in the order asks arrive (`TabsAsk`).
        askTabs: (ask: TabsAsk) => void;
        initial: KeptSnapshot;
        // One key of `window` as every other window kept it, closed ones that
        // can come back included.
        otherWindows: (key: string) => unknown[];
        onChange: (
          listener: (file: KeptFile, key: string, value: unknown) => void,
        ) => () => void;
        // What each change to the tabs changed, this window's and the
        // others' (`TabsChanged`).
        onTabsChanged: (listener: (told: TabsChanged) => void) => () => void;
        set: (file: KeptFile, key: string, value: unknown) => void;
      };
      // Tells the main process something the person did that only the
      // window sees, for the action log (`client/lib/actions.ts`). Absent
      // outside Electron.
      recordAction?: (action: WindowAction) => void;
      // Hands main the window's way of finishing what it has put off, which
      // a quit runs and waits on before the app exits (`shared/leaving.ts`).
      // Absent outside Electron.
      onLeaving?: (finish: () => Promise<void>) => void;
      // Hands main the window's answer to which of its open files are not
      // saved (`shared/unsaved-files.ts`), tried again first with `saves`.
      // Absent outside Electron.
      onUnsavedFilesAsked?: (
        read: (ask: { saves: boolean }) => Promise<UnsavedFiles>,
      ) => void;
      // What main says of each guest in the window's `<webview>`s
      // (`GuestStateMessage`), each heard before the guest's event it was
      // sent ahead of. Answers a way to stop listening. Absent outside
      // Electron.
      onGuestState?: (
        listener: (told: GuestStateMessage) => void,
      ) => () => void;
      // Hands main the window's question before a close the person asked
      // for (`shared/window-close.ts`): true to close, false to stay, and a
      // promise while the person is asked. Answers a way to take it back.
      // Absent outside Electron.
      onCloseAsked?: (ask: () => boolean | Promise<boolean>) => () => void;
      // Dev-only: forward a renderer log entry to the main-process dev log.
      rendererLog?: (entry: { args: unknown[]; level: string }) => void;
      // Hand files to the OS as a native drag, by where they are on the
      // computer. Absent outside Electron, which is what makes a surface stop
      // offering the drag at all.
      startFileDrag?: (files: string[]) => void;
      // The two-letter country the OS region names, which dates and numbers
      // are formatted by. Absent outside Electron or when the OS names none.
      systemRegion?: string;
      windowType?: "app" | "pages";
      // Where this launch runs the workspace in its host process: what the
      // preload's handover of each port to it carries
      // (`client/rpc/host-link.ts`). Absent where main runs the workspace,
      // and outside Electron.
      workspacePortNonce?: string;
    };
    electron: ElectronAPI;
  }
}
