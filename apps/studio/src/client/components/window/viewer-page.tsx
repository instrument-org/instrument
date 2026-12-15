import {
  useAskInNewChat,
  useSetViewerEnabled,
} from "@/client/components/extension-viewer";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { WindowContext } from "@/client/components/window/context";
import { rpcClient } from "@/client/rpc/client";
import { type ViewerInfo } from "@/shared/viewers";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";

import { ViewerMark } from "./viewer-mark";

/** Where Settings › Skills is, which lists the skill a viewer is beside. */
const SKILLS_HREF = "/settings/skills";

/**
 * A viewer's page, as an app has one: its mark and name, the files it
 * opens, its sample opened beside the page in a file tab of its own (the
 * viewer is never drawn on the page itself), turning it off, and a way to
 * ask for changes to it.
 */
export function ViewerPage({ id }: { id: string }) {
  const { data: viewers, isPending } = useQuery(
    rpcClient.viewers.list.queryOptions(),
  );
  const viewer = viewers?.find((each) => each.id === id);
  if (isPending) {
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
  const setEnabled = useSetViewerEnabled();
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
              {[
                "Viewer",
                `Opens ${listOf(opens)} files`,
                viewer.enabled ? "" : "Off",
              ]
                .filter((part) => part !== "")
                .join(" · ")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!viewer.enabled ? (
              <Button
                onClick={() => {
                  void setEnabled(viewer, true);
                }}
                size="sm"
              >
                Turn On
              </Button>
            ) : sample && appWindow ? (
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
                {viewer.enabled && (
                  <DropdownMenuItem
                    onClick={() => {
                      void setEnabled(viewer, false);
                    }}
                  >
                    Turn Off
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
      </div>
    </div>
  );
}

/** What a chat is asked when the person asks for changes to a viewer. */
export function viewerChangeRequest(viewer: ViewerInfo) {
  return `Change the ${viewer.name} viewer in ${viewer.folder}/: `;
}

/** ".px", ".px and .pxs", ".a, .b and .c". */
function listOf(items: string[]) {
  return items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}
