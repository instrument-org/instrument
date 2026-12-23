import { Button } from "@/client/components/ui/button";
import { InstrumentLead } from "@/client/components/toast-brand-leads";
import {
  aboutChat,
  aboutFile,
  aboutFiles,
  AppLead,
  copiedFile,
  FileLead,
  fileLine,
} from "@/client/components/toast-leads";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";

import { DebugState } from "../-shell";
import { type NoticesStateId, noticesStatesOn } from "../-states/notices";

const noop = () => {
  // Shown for its button only.
};

const undo = { label: UNDO_LABEL, onClick: noop };

// Each one is a toast the app really shows, with its own words.
const examples = {
  "app-toast": {
    note: "An app leads with its own icon.",
    show: () =>
      toast("Connected Linear", {
        description: "You can use it in your chats.",
        lead: <AppLead name="Linear" site="linear.app" />,
      }),
  },
  "brief-toast": {
    note: "One line, gone after a few seconds.",
    show: () => toast.success("Copied the question"),
  },
  "chat-toast": {
    note: "The line counts what went with it.",
    show: () =>
      toast("Moved to Trash", {
        ...aboutChat("Quiet dishwashers under $900", 3),
        action: undo,
      }),
  },
  "copied-toast": {
    note: "A small confirmation keeps its name on the same row.",
    show: () => toast.success("Copied", copiedFile("/pricing-page.png")),
  },
  "developer-toast": {
    note: "Shows only in developer mode, marked so nobody mistakes it for one people see.",
    show: () => toast.dev("Developer mode is off"),
  },
  "error-toast": {
    note: "Keeps its red mark and names the file under it. In developer mode the error’s own text shows too.",
    show: () =>
      toast.error("Couldn’t open the file", {
        cause: new Error("ENOENT: no such file or directory, open 'notes.md'"),
        line: fileLine({ path: "/notes.md" }),
      }),
  },
  "error-toast-action": {
    note: "The way to fix it is a button, under the words where there is a sentence.",
    show: () =>
      toast.error("Couldn’t delete the chat", {
        action: { label: "Try again", onClick: noop },
        description:
          "Close anything using its folder, like an editor or a terminal.",
        line: "Quiet dishwashers under $900",
      }),
  },
  "file-toast": {
    note: "A long name is cut in its middle and keeps its extension.",
    show: () =>
      toast("Moved to Trash", {
        ...aboutFile({
          path: "/quarterly-planning-notes-and-figures-for-the-board-final.xlsx",
        }),
        action: undo,
      }),
  },
  "files-toast": {
    note: "The first two stand for the rest.",
    show: () =>
      toast("Moved 14 items to Trash", {
        ...aboutFiles(
          [
            "/pricing-page-faq.md",
            "/figures.csv",
            ...Array.from({ length: 12 }, () => "/a"),
          ].map((path: string) => ({ path })),
        ),
        action: undo,
      }),
  },
  "info-toast": {
    note: "Why something didn’t happen yet, and what to do.",
    show: () =>
      toast.info("Models are still loading", {
        description: "Try sending again in a moment.",
      }),
  },
  "message-toast": {
    note: "Something happened that the person should know about.",
    show: () =>
      toast("Kept both edits", {
        description:
          "You and Instrument changed the same lines of pricing-page-faq.md.",
        lead: <FileLead path="/pricing-page-faq.md" />,
      }),
  },
  "progress-toast": {
    note: "Stays until its work is done, with how much is left.",
    show: () => {
      const id = "progress-toast";
      toast.loading("Downloading version 3.1.15", {
        action: {
          label: "Done",
          onClick: () => {
            toast.dismiss(id);
          },
        },
        id,
        lead: <InstrumentLead />,
        line: "About 1 minute left · 2.4 MB/s",
        progress: 38,
      });
    },
  },
} satisfies Record<
  NoticesStateId<"toasts">,
  { note: string; show: () => void }
>;

export function Toasts() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-8">
      <p className="text-sm text-muted-foreground">
        Toasts appear at the window’s top right. Each button here shows one the
        app really sends.
      </p>
      <div className="flex flex-col gap-4">
        {noticesStatesOn("toasts").map((state) => {
          const example = examples[state.id];
          return (
            <DebugState id={state.id} key={state.id}>
              <section className="flex items-center justify-between gap-4 rounded-xl border bg-card p-4">
                <div className="flex flex-col gap-0.5">
                  <p className="text-sm font-medium">{state.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {example.note}
                  </p>
                </div>
                <Button onClick={example.show} size="sm" variant="outline">
                  Show
                </Button>
              </section>
            </DebugState>
          );
        })}
      </div>
    </div>
  );
}
