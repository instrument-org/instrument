import "./styles/globals.css";

import ReactDOM, { type Root } from "react-dom/client";
import { getDefaultStore } from "jotai";

import { App } from "./app";
import { featuresAtom } from "./atoms/features";
import { FileSystemIconSpriteSheet } from "./components/extend/file-system-icons";
import { AppWindow } from "./components/window/app-window";
import { signInsWaitingAtom } from "./components/window/use-sign-in-landing";
import { chatUpAtom } from "./components/window/window-tabs";
import { initBeforeLeaving } from "./lib/before-leaving";
import { initBrowserNavigationNotices } from "./lib/browser-navigation-notices";
import { initBrowserPool } from "./lib/browser-pool";
import { initExceptionCapture } from "./lib/capture-exception";
import { installFocusRing } from "./lib/focus-ring";
import { firstAnswers } from "./lib/first-answers";
import { initWheelZoom } from "./lib/page-chords";
import { installPageZoom } from "./lib/page-zoom";
import { initNetworkStatusForwarding } from "./lib/network-status-forwarding";
import { reportClosedRPCPort } from "./lib/report-closed-rpc-port";
import { watchLayoutShifts } from "./lib/layout-shifts";
import { watchScrollFades } from "./lib/scroll-fades";
import { watchSlowChatOpens } from "./lib/slow-chat-opens";
import { watchMissedPresses } from "./lib/missed-presses";
import { watchSlowFrames } from "./lib/slow-frames";
import { initDebugRpcBridge } from "./lib/debug-rpc-bridge";
import { initStudioDrive } from "./lib/studio-drive";
import { initSystemContextMenuOnShift } from "./lib/system-context-menu-on-shift";
import { initUnsavedFiles } from "./lib/unsaved-files";
import { watchOpenOverlays } from "./lib/window-drag-overlays";
import { sharedQueryClient } from "./lib/tab-router";
import { endAgentWork } from "./lib/end-agent-work";
import { queryClient } from "./router";
import {
  onHostRun,
  onHostStop,
  refetchQueriesCutOffByHost,
} from "./rpc/client";

declare global {
  var __studioRoot: Root | undefined;
}

initExceptionCapture();
installPageZoom();
initUnsavedFiles();
initBeforeLeaving();
initDebugRpcBridge();
initNetworkStatusForwarding();
watchOpenOverlays();
watchScrollFades();
installFocusRing();
initSystemContextMenuOnShift();
// The app window's tabs share one query client; every other window has the
// single router's.
refetchQueriesCutOffByHost(
  window.api.windowType === "app" ? sharedQueryClient : queryClient,
);

function start() {
  const rootElement = document.querySelector("#root");
  if (!rootElement) {
    return;
  }
  // The window out of sight that mounts pages while no app window is open
  // draws nothing: it only mounts the guests main gives it.
  if (window.api.windowType === "pages") {
    initBrowserPool();
    return;
  }
  // The app window hosts its tabs in this one web contents (AppWindow).
  // Outside it (a debug page in a browser, a test) the single-router App.
  const isAppWindow = window.api.windowType === "app";

  let root = globalThis.__studioRoot;
  if (!root) {
    root = ReactDOM.createRoot(rootElement);
    globalThis.__studioRoot = root;
  }

  // Beside either root, the file browser's own type icons, drawn by
  // reference: a file named anywhere in any window (a reply's file chips, a
  // chat's marks) wears the same colored mark it has in the computer view.
  root.render(
    <>
      <FileSystemIconSpriteSheet />
      {isAppWindow ? <AppWindow /> : <App />}
    </>,
  );

  if (isAppWindow) {
    // Subscribe the browser webview pool to main-process mount/unmount
    // commands for the lifetime of the renderer: every browser guest is
    // mounted here.
    initBrowserPool();
    initWheelZoom();
    initBrowserNavigationNotices();
    // The window's tabs, for driving scripts.
    initStudioDrive();
    watchLayoutShifts();
    watchMissedPresses(new AbortController().signal);
    const frames = watchSlowFrames();
    const store = getDefaultStore();
    // A sign-in to an app ends with the run of the host it started in.
    const endSignIns = () => {
      store.set(signInsWaitingAtom, new Map());
    };
    onHostRun(endSignIns);
    onHostStop(endSignIns);
    onHostStop(() => {
      endAgentWork(sharedQueryClient);
    });
    watchSlowChatOpens({
      chatUp: () => store.get(chatUpAtom),
      subscribe: (onChange) => store.sub(chatUpAtom, onChange),
    });
    const profileWhenFlagged = () => {
      frames.setProfiling(store.get(featuresAtom).frame_profiler === true);
    };
    store.sub(featuresAtom, profileWhenFlagged);
    profileWhenFlagged();
    reportClosedRPCPort().catch(() => {
      // The main process logs a report that failed to send.
    });
  }
}

// An app window draws once what its layout needs is in (`firstAnswers`).
if (window.api.windowType === "app") {
  void firstAnswers().then(start);
} else {
  start();
}
