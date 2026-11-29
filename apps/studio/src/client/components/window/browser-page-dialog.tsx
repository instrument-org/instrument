import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { rpcClient } from "@/client/rpc/client";
import { type PageDialog, type PageDialogAnswer } from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

/** The oldest dialog a tab's page is waiting on, or null. */
export function useGuestPageDialog(
  targetId: BrowserTargetId | null,
): PageDialog | null {
  const { data } = useQuery(
    rpcClient.browser.live.pageDialogs.experimental_liveOptions(),
  );
  return data?.find((dialog) => dialog.targetId === targetId) ?? null;
}

/** The tabs whose pages wait on a dialog of their own. */
export function usePageDialogTargets(): ReadonlySet<BrowserTargetId> {
  const { data } = useQuery({
    ...rpcClient.browser.live.pageDialogs.experimental_liveOptions(),
    select: (dialogs) => new Set(dialogs.map((dialog) => dialog.targetId)),
  });
  return data ?? NO_TARGETS;
}

const NO_TARGETS: ReadonlySet<BrowserTargetId> = new Set();

/**
 * A page's own dialog over its tab, the way a browser shows one: the page
 * stays in view behind it and waits until it is answered.
 */
export function PageDialogSheet({ dialog }: { dialog: PageDialog }) {
  const [text, setText] = useState(dialog.defaultValue ?? "");
  const { isPending, mutate } = useMutation(
    rpcClient.browser.answerPageDialog.mutationOptions(),
  );
  const answer = (given: PageDialogAnswer) => {
    mutate({ answer: given, id: dialog.id });
  };
  // Worded as Safari asks when a page holds its going up.
  const going =
    dialog.kind === "leave"
      ? {
          accept: "Leave Page",
          message: "Are you sure you want to leave this page?",
        }
      : dialog.kind === "reload"
        ? {
            accept: "Reload Page",
            message: "Are you sure you want to reload this page?",
          }
        : undefined;
  const title = `From “${dialog.site}”:`;
  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center p-6"
      role="presentation"
    >
      <form
        aria-label={title}
        className="w-full max-w-72 space-y-4 rounded-2xl border bg-popover p-5 shadow-float-lg"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            answer({ accept: false });
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          answer(
            dialog.kind === "prompt"
              ? { accept: true, text }
              : { accept: true },
          );
        }}
        role="dialog"
      >
        <div className="space-y-1">
          <p className="text-sm font-semibold break-words">{title}</p>
          <p className="text-sm break-words whitespace-pre-wrap">
            {going?.message ?? dialog.message}
          </p>
        </div>
        {dialog.kind === "prompt" && (
          <Input
            aria-label={dialog.message || "Answer"}
            autoFocus
            onChange={(event) => {
              setText(event.target.value);
            }}
            spellCheck={false}
            value={text}
          />
        )}
        <div className="flex gap-2 *:flex-1">
          {dialog.kind !== "alert" && (
            <Button
              disabled={isPending}
              onClick={() => {
                answer({ accept: false });
              }}
              type="button"
              variant="secondary"
            >
              {going ? "Stay on Page" : "Cancel"}
            </Button>
          )}
          <Button
            autoFocus={dialog.kind !== "prompt"}
            disabled={isPending}
            type="submit"
            variant="brand"
          >
            {going?.accept ?? "OK"}
          </Button>
        </div>
      </form>
    </div>
  );
}
