import { onFilesMoved } from "@/client/lib/kept-state";
import { rewriteRouterHistory } from "@/client/lib/tab-router-history";
import { type FilesMoved } from "@/shared/kept-state";
import { movedFilesAddress } from "@/shared/computer-href";
import { pathAfterMoves } from "@/shared/window/host-path";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  type FilesIntent,
  movedStep,
  nextStep,
  routedStep,
  type SettledStep,
  sentStep,
  shownStepOf,
  springEnded,
  sprungStep,
} from "./files-step";

/**
 * Moves the Files tab the way a change asks. `endSpring` is the end of a drag
 * that opened folders under itself: `dropped` into one of them, or not.
 */
export type GoFiles = (
  intent: FilesIntent | { dropped: boolean; type: "endSpring" },
) => void;

/**
 * Where the Files tab stands: the step its address holds, with the steps it
 * has just written shown ahead of the router rendering them (`ShownStep`).
 * `go` writes a change to the address, synchronously, as a step of its own or
 * in place of the one on screen; `arrivals` counts the address moving on its
 * own (back, forward, a place picked elsewhere), and `opened` the files the
 * tab has opened, a renamed or moved one still being the same.
 *
 * `tabId` is the tab, which follows the files and folders the app renames or
 * moves anywhere, but for what was done in the tab itself.
 */
export function useFilesStep(routed: SettledStep, tabId?: string) {
  const navigate = useNavigate();
  const router = useRouter();
  const [shown, setShown] = useState(() => shownStepOf(routed));
  // Read during render, as the props of an address that has moved.
  const next = routedStep(shown, routed);
  if (next !== shown) {
    setShown(next);
  }
  // What `go` builds on: every change made in one event sees the ones made
  // before it, which the state of the render it was handed cannot.
  const latest = useRef(next);
  useLayoutEffect(() => {
    latest.current = shown;
  }, [shown]);
  const send = (
    step: SettledStep,
    write: "push" | "replace",
    { isMove = false }: { isMove?: boolean } = {},
  ) => {
    latest.current = sentStep(latest.current, step, { isMove });
    setShown(latest.current);
    void navigate({
      replace: write === "replace",
      search: step,
      to: "/files",
    });
  };
  const go: GoFiles = (intent) => {
    if (intent.type === "endSpring") {
      if (latest.current.sprungFrom === undefined) {
        return;
      }
      const ended = springEnded(latest.current, intent.dropped);
      latest.current = ended.shown;
      setShown(latest.current);
      for (const each of ended.writes) {
        send(each.step, each.write);
      }
      return;
    }
    if (intent.type === "rename" && intent.host) {
      // The rest of the tab's history follows here as well as in main, whose
      // word can come after this step has written the history it finds.
      const where = pathAfterMoves([intent.host]);
      rewriteRouterHistory(router, (href) =>
        movedFilesAddress(href, where, window.api.homeDir),
      );
    }
    const from = latest.current.step;
    const { step, write } = nextStep(from, intent);
    if (write === "none") {
      return;
    }
    if (intent.type === "spring") {
      latest.current = sprungStep(latest.current, from);
    }
    send(step, write, {
      isMove: intent.type === "fileMoved" || intent.type === "rename",
    });
  };
  // Main rewrites the tab's address the same way, and finds it already there:
  // the router made for a tab whose address changed under it would draw the
  // screen, and the file open in it, afresh.
  const follow = useEffectEvent((moves: FilesMoved["moves"]) => {
    const where = pathAfterMoves(moves);
    const moved = (href: string) =>
      movedFilesAddress(href, where, window.api.homeDir);
    const { href } = router.history.location;
    const to = moved(href);
    if (to === href) {
      return;
    }
    rewriteRouterHistory(router, moved);
    latest.current = sentStep(
      latest.current,
      movedStep(latest.current.step, where, window.api.homeDir),
      { isMove: true },
    );
    setShown(latest.current);
    router.history.replace(to);
  });
  useEffect(
    () =>
      onFilesMoved(({ exceptTab, moves }) => {
        if (tabId === undefined || tabId !== exceptTab) {
          follow(moves);
        }
      }),
    [tabId],
  );
  return {
    arrivals: next.arrivals,
    go,
    opened: next.opened,
    step: next.step,
  };
}
