import { useWindow } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { ShellContext } from "@/client/components/window/shell-context";
import { useWindowTabs } from "@/client/components/window/window-tabs";
import { createDraftAtom } from "@/client/drafts/store";
import { appMentionToken } from "@/client/lib/app-mention";
import { rpcClient } from "@/client/rpc/client";
import { type SignInDestinationOrLink } from "@/client/components/window/use-sign-in-landing";
import { useMutation } from "@tanstack/react-query";
import { atom, useSetAtom } from "jotai";
import { useContext } from "react";
import { ulid } from "ulid";
import { toast } from "@/client/lib/toast";

/** Says why nothing connected when the person chose some other folder in the Mac's panel. */
export function toastOtherFolder(name: string) {
  toast.error(`Couldn’t connect ${name}`, {
    description: "Try again and press Allow without choosing another folder.",
  });
}

/**
 * The sign-ins a Connect press set an app up for, by the app's slug, and
 * where each starts: the app's page starts it once the app is there, so
 * the press that set the app up is the one that signs in. The page takes it
 * off once it has started.
 */
export const signInsDueAtom = atom<
  ReadonlyMap<string, SignInDestinationOrLink>
>(new Map());

/**
 * Connect presses made off a service's own page, by the directory entry's
 * slug, and whether each asks for another account: the press opens the
 * page, which connects (`useDueConnect`), so what connecting asks of the
 * person (macOS's go-ahead, a sign-in) comes up over the app it is for,
 * and the page shows how it ended.
 */
export const connectsDueAtom = atom<ReadonlyMap<string, { another: boolean }>>(
  new Map(),
);

/**
 * Connect on a service the directory lists, from anywhere but its own page:
 * notes the connect as due and leaves opening the page to the caller, whose
 * surface knows where its pages open.
 */
export function useConnectOnPage() {
  const setConnectsDue = useSetAtom(connectsDueAtom);
  return (entry: { slug: string }, { another = false } = {}) => {
    setConnectsDue((current) => new Map(current).set(entry.slug, { another }));
  };
}

/**
 * Connect on a service the directory lists: set up from the directory's
 * own way in, with no conversation, and open the app's page, which starts
 * the sign-in there and then, or asks for the key. A way in the directory
 * cannot finish alone goes to the agent instead: the press already said
 * what to ask, so a page alone in its tab turns into that chat, as its own
 * box's send does, and anywhere else the request waits in a draft beside it.
 */
export function useConnectFromDirectory() {
  const { ask, chatId, openScreen } = useWindow();
  const groupTab = useGroupTab();
  const from = groupTab?.id;
  const shell = useContext(ShellContext);
  const createDraft = useSetAtom(createDraftAtom);
  const windowTabs = useWindowTabs();
  const askAgent = (prompt: string) => {
    const modelURI = shell?.defaultModelURI;
    if (
      shell === null ||
      modelURI === undefined ||
      chatId !== undefined ||
      from === undefined ||
      windowTabs.besideOf(from) !== undefined
    ) {
      ask(prompt, { from });
      return;
    }
    const now = Date.now();
    const id = ulid();
    createDraft({
      createdAt: now,
      id,
      updatedAt: now,
      words: prompt,
    });
    shell.startChat(
      id,
      { modelChoice: shell.defaultModelChoice, modelURI, prompt },
      from,
      { fromPage: true },
    );
  };
  const setSignInsDue = useSetAtom(signInsDueAtom);
  // Settled here rather than in `mutate`'s own callbacks, which never run
  // once the pressed control is gone: the set-up card on the app's page
  // can go as soon as the app it set up is there, before the answer comes.
  const setUp = useMutation({
    mutationFn: async ({
      allowedToRun,
      another,
      entry,
      opensPage,
    }: {
      allowedToRun: string | undefined;
      another: boolean;
      entry: { name: string; slug: string };
      opensPage: boolean;
    }) => ({
      another,
      entry,
      opensPage,
      result: await rpcClient.workspace.apps.setUp.call({
        ...(allowedToRun !== undefined && { allowedToRun }),
        slug: entry.slug,
      }),
    }),
    onError: (error, { entry }) => {
      toast.error("Couldn’t set up the app", {
        cause: error,
        line: entry.name,
      });
    },
    onSuccess: ({ another, entry, opensPage, result }) => {
      if (result.kind === "set-up") {
        if (result.otherFolder) {
          toastOtherFolder(entry.name);
        }
        if (result.signsIn) {
          setSignInsDue((current) =>
            new Map(current).set(result.slug, "external"),
          );
        }
        if (opensPage) {
          openScreen(`/apps/${result.slug}`);
        }
      } else {
        askAgent(
          another
            ? `Connect another ${appMentionToken(entry)} account`
            : `Connect ${appMentionToken(entry)}`,
        );
      }
    },
  });
  return {
    /** Asks the agent to connect what the directory cannot, as a press that set nothing up does. */
    askAgent,
    connect: (
      entry: { name: string; slug: string },
      {
        allowedToRun,
        another = false,
        opensPage = true,
      }: {
        /**
         * The go-ahead to run the service's server on this computer: what
         * the pressed card said would run. Only a card that said it gives it.
         */
        allowedToRun?: string;
        another?: boolean;
        /** Off for a press on the service's own page, which shows the new account where it stands. */
        opensPage?: boolean;
      } = {},
    ) => {
      setUp.mutate({ allowedToRun, another, entry, opensPage });
    },
    isConnecting: setUp.isPending,
  };
}
