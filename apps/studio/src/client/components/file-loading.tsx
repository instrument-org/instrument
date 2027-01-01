import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";

import { cn } from "@/client/lib/utils";

import { Spinner } from "./ui/spinner";

// Long enough that switching between files already on disk never reaches it,
// short enough that a wait which does reach it has not yet started to read as
// nothing happening.
export const SPINNER_DELAY_MS = 500;

/** How soon after one part of a file's wait ends the next goes on with it. */
const SAME_WAIT_MS = 100;

/** The wait under way in a viewer, over the parts it is shown in. */
const FileWaitContext = createContext<null | ReturnType<typeof fileWait>>(null);

function fileWait() {
  let parts = 0;
  let endedAt = Number.NEGATIVE_INFINITY;
  let startedAt = 0;
  return {
    /** Counts a part that began at `since` until the function returned is called. */
    begin: (since: number) => {
      parts += 1;
      startedAt = since;
      return () => {
        parts -= 1;
        endedAt = Date.now();
      };
    },
    /** When the wait a part starting now belongs to began. */
    since: () => {
      const now = Date.now();
      return parts > 0 || now - endedAt < SAME_WAIT_MS ? startedAt : now;
    },
  };
}

/**
 * Makes one wait of the several a viewer has on the way to its file (its
 * code, the file, the parse), each a `FileLoading` of its own: the next goes
 * on from where the last left off, rather than taking the spinner down for
 * another half second.
 */
export function OneFileWait({ children }: { children: ReactNode }) {
  const [wait] = useState(fileWait);
  return <FileWaitContext value={wait}>{children}</FileWaitContext>;
}

/**
 * The wait every file shows on its way into the artifact panel, whichever
 * viewer is about to render it.
 *
 * Nothing at all for the first half second, then a spinner. Most of these waits
 * are over well before that: a file already parsed, or a small one, appears in
 * a frame or two, and anything drawn in that window is a flicker between two
 * documents rather than a sign of progress. What is left after the delay are
 * the waits long enough to look broken without it -- the first PDF of a
 * session, which compiles the PDF engine, or a large workbook.
 *
 * The delay is per file rather than per panel (`OneFileWait`): flipping
 * quickly through several files shows nothing throughout. The spinner fades
 * in, so a wait that ends just past the delay doesn't blink.
 *
 * It marks itself `data-file-loading`, `quiet` before the spinner, so what is
 * drawn over something else can stay out of sight until it has a file to show.
 */
export function FileLoading() {
  const wait = useContext(FileWaitContext);
  const [since] = useState(() => wait?.since() ?? Date.now());
  const [spinner, setSpinner] = useState<"fades-in" | "goes-on" | undefined>(
    () => (Date.now() - since >= SPINNER_DELAY_MS ? "goes-on" : undefined),
  );

  useEffect(() => wait?.begin(since), [since, wait]);
  useEffect(() => {
    const timer = setTimeout(
      () => {
        setSpinner((shown) => shown ?? "fades-in");
      },
      since + SPINNER_DELAY_MS - Date.now(),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [since]);

  if (spinner === undefined) {
    return <span data-file-loading="quiet" hidden />;
  }

  return (
    <div
      className={cn(
        "flex size-full items-center justify-center",
        spinner === "fades-in" && "animate-in duration-200 fade-in-0",
      )}
      data-file-loading=""
    >
      <Spinner className="size-8 text-muted-foreground" delay={0} />
    </div>
  );
}
