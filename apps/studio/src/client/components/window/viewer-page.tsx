import {
  useAskInNewChat,
  viewerChangeRequest,
} from "@/client/components/extension-viewer";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { featuresAtom } from "@/client/atoms/features";
import { WindowContext } from "@/client/components/window/context";
import { useRecentFiles } from "@/client/hooks/use-recent-files";
import { useViewerList } from "@/client/hooks/use-viewers";
import { extensionOf } from "@/shared/rendered-kinds";
import { type ViewerInfo } from "@/shared/viewers";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { useAtomValue } from "jotai";
import { useContext } from "react";

import { shortActivityLabel } from "./chats";
import { FileMark } from "./file-mark";
import { useMinuteClock } from "./use-minute-clock";
import { ViewerMark } from "./viewer-mark";

/** Where Settings › Skills is, which lists the skill a viewer is beside. */
const SKILLS_HREF = "/settings/skills";

/** How many of the files of its types the person opened a viewer's page lists. */
const RECENT_FILES_SHOWN = 5;

/**
 * A viewer's page, as an app has one: its mark and name, the files it
 * opens, its sample opened beside the page in a file tab of its own (the
 * viewer is never drawn on the page itself), a way to ask for changes to
 * it, and the files of its types the person opened last.
 */
export function ViewerPage({ id }: { id: string }) {
  const isOn = useAtomValue(featuresAtom).viewers;
  const list = useViewerList();
  const viewer = list?.viewers.find((each) => each.id === id);
  // A page left open when the Developer flag Viewers goes off.
  if (!isOn) {
    return (
      <div className="grid h-full place-items-center p-8 text-sm text-muted-foreground">
        Viewers are turned off in Developer settings.
      </div>
    );
  }
  if (!list) {
    return null;
  }
  if (!viewer) {
    return (
      <div className="grid h-full place-items-center p-8 text-sm text-muted-foreground">
        This viewer isn’t in your Skills folder.
      </div>
    );
  }
  return <ViewerPageBody viewer={viewer} />;
}

function ViewerPageBody({ viewer }: { viewer: ViewerInfo }) {
  const appWindow = useContext(WindowContext);
  const ask = useAskInNewChat();
  const opens = viewer.extensions.map((extension) => `.${extension}`);
  const sample = viewer.sample;
  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-y-auto scroll-fade-y px-8 pt-8 pb-10 outline-none"
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-2xl">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
          <ViewerMark className="size-12" viewer={viewer} />
          <div className="min-w-40 flex-1">
            <h1 className="truncate font-serif text-3xl leading-tight font-normal tracking-tight">
              {viewer.name}
            </h1>
            <p className="truncate text-[13px] leading-5 text-muted-foreground">
              Viewer · Opens {listOf(opens)} files
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {sample && appWindow ? (
              <Button
                className="text-foreground"
                onClick={() => {
                  appWindow.openPath(sample, { gesture: "split" });
                }}
                size="sm"
                variant="outline"
              >
                Open Sample
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label="More"
                  className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
                  type="button"
                >
                  <DotsThreeIcon className="size-4" weight="bold" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {appWindow && (
                  <DropdownMenuItem
                    onClick={() => {
                      appWindow.openScreen(SKILLS_HREF);
                    }}
                  >
                    Show in Skills
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {viewer.description ? (
          <p className="mt-4 text-[15px] leading-6 text-foreground/80">
            {viewer.description}
          </p>
        ) : null}
        {ask && (
          <button
            className="mt-8 flex h-11 w-full items-center rounded-xl px-4 text-left text-[15px] text-muted-foreground ring-1 ring-foreground/12 ring-inset hover:bg-foreground/4"
            onClick={() => {
              ask(viewerChangeRequest(viewer));
            }}
            type="button"
          >
            Ask for changes to {viewer.name}
          </button>
        )}
        <RecentFiles viewer={viewer} />
      </div>
    </div>
  );
}

/** The files of the viewer's types the person opened, newest first; each opens on a press. */
function RecentFiles({ viewer }: { viewer: ViewerInfo }) {
  const appWindow = useContext(WindowContext);
  const { files } = useRecentFiles();
  const now = useMinuteClock();
  const shown = files
    .filter((file) => viewer.extensions.includes(extensionOf(file.path)))
    .slice(0, RECENT_FILES_SHOWN);
  if (!appWindow || shown.length === 0) {
    return null;
  }
  return (
    <section className="mt-8">
      <h2 className="px-1 text-[13px] leading-5 font-medium text-muted-foreground">
        Recent files
      </h2>
      <div className="mt-2 divide-y divide-border rounded-2xl border border-border bg-card">
        {shown.map((file) => (
          <button
            className="flex w-full items-center gap-3 px-5 py-3 text-left first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/50"
            key={file.path}
            onClick={() => {
              appWindow.openPath(file.path);
            }}
            type="button"
          >
            <FileMark
              className="size-4 shrink-0"
              hostPath={file.path}
              name={file.name}
            />
            <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
            <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
              {shortActivityLabel(new Date(file.openedAt), now)}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** ".px", ".px and .pxs", ".a, .b and .c". */
function listOf(items: string[]) {
  return items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}
