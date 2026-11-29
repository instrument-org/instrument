import { useWindow } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { appMentionToken } from "@/client/lib/app-mention";
import { rpcClient } from "@/client/rpc/client";
import { type SignInDestination } from "@/client/components/window/use-sign-in-landing";
import { useMutation } from "@tanstack/react-query";
import { atom, useSetAtom } from "jotai";
import { toast } from "@/client/lib/toast";

/**
 * The sign-ins a Connect press set an app up for, by the app's slug, and
 * where each starts: the app's page starts it once the app is there, so
 * the press that set the app up is the one that signs in. The page takes it
 * off once it has started.
 */
export const signInsDueAtom = atom<ReadonlyMap<string, SignInDestination>>(
  new Map(),
);

/**
 * Connect on a service the directory lists: set up from the directory's
 * own way in, with no conversation, and open the app's page, which starts
 * the sign-in there and then, or asks for the key. A way in the directory
 * cannot finish alone goes to the agent instead, as a request the person
 * sends, opened beside the tab it was asked from.
 */
export function useConnectFromDirectory() {
  const { ask, openScreen } = useWindow();
  const from = useGroupTab()?.id;
  const setSignInsDue = useSetAtom(signInsDueAtom);
  // Settled here rather than in `mutate`'s own callbacks, which never run
  // once the pressed control is gone: a row offering a service leaves the
  // list as soon as the app it set up is there, before the answer comes.
  const setUp = useMutation({
    mutationFn: async ({
      another,
      entry,
    }: {
      another: boolean;
      entry: { name: string; slug: string };
    }) => ({
      another,
      entry,
      result: await rpcClient.apps.setUp.call({ slug: entry.slug }),
    }),
    onError: (error) => {
      toast.error("Couldn't set up the app", { cause: error });
    },
    onSuccess: ({ another, entry, result }) => {
      if (result.kind === "set-up") {
        if (result.signsIn) {
          setSignInsDue((current) =>
            new Map(current).set(result.slug, "external"),
          );
        }
        openScreen(`/apps/${result.slug}`);
      } else {
        ask(
          another
            ? `Connect another ${appMentionToken(entry)} account`
            : `Connect ${appMentionToken(entry)}`,
          { from },
        );
      }
    },
  });
  return {
    connect: (
      entry: { name: string; slug: string },
      { another = false }: { another?: boolean } = {},
    ) => {
      setUp.mutate({ another, entry });
    },
    isConnecting: setUp.isPending,
  };
}
