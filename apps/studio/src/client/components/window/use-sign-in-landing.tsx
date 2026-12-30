import { openEditAccount } from "@/client/atoms/edit-account-modal";
import { AppLead } from "@/client/components/toast-leads";
import {
  accountOffer,
  findApp,
  saidTitle,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { type OpenAsk } from "@/client/components/window/open-ask";
import { accountName } from "@/client/components/window/account-mark";
import { rpcClient } from "@/client/rpc/client";
import { type AppListItem, splitWay } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { atom, useAtom } from "jotai";
import { useEffect, useEffectEvent } from "react";
import { toast } from "@/client/lib/toast";

/** The service's other account by its name, or how many there are to tell one from. */
function othersOf(slug: string, apps: readonly AppListItem[]): string {
  const service = apps.find((app) => app.slug === slug)?.service;
  const [only, ...more] = apps.filter(
    (app) =>
      app.slug !== slug && app.service === service && !app.neverConnected,
  );
  return more.length > 0
    ? "your others"
    : ((only && accountName(only)) ?? "your other one");
}

/** Where a sign-in page opens: the window's own browser, or the user's. */
export type SignInDestination = "app" | "external";

/**
 * Where a sign-in goes, which can also be a link copied for the person to
 * open in whichever browser or profile they sign in with.
 */
export type SignInDestinationOrLink = SignInDestination | "link";

/**
 * The app sign-ins started from the window and not yet finished, by slug,
 * with when the app's connection record was last written as the sign-in
 * started and whether it started in a chat. Held by the window rather than by
 * the controls that started one, since opening the sign-in page in the
 * window's browser can take the screen those controls were on.
 */
export const signInsWaitingAtom = atom<
  ReadonlyMap<
    string,
    {
      from: number | undefined;
      inChat: boolean;
      where: SignInDestinationOrLink;
    }
  >
>(new Map());

/**
 * Lands a finished sign-in where it was started: once an app the window is
 * waiting on connects, a toast says so, and a sign-in started outside a chat
 * brings the app's page back up wherever the sign-in page took the window.
 * One a chat asked for leaves the window where it is: the sign-in page opened
 * beside the chat, and the chat's card says the app is connected. A sign-in
 * the provider declined, that failed or that lapsed is let go without either.
 */
export function useSignInLanding(
  openScreen: (href: string, options?: OpenAsk) => void,
) {
  const [waiting, setWaiting] = useAtom(signInsWaitingAtom);
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const appsBySlug = useAppsBySlug();

  const land = useEffectEvent(() => {
    if (waiting.size === 0 || !apps.data) {
      return;
    }
    const settled = new Set<string>();
    for (const [slug, started] of waiting) {
      const { from, inChat } = started;
      const app = findApp(apps.data, slug);
      const { app: base, way } = splitWay(slug);
      const status = app?.status;
      if (status === "connected") {
        settled.add(slug);
        const shown = appsBySlug.get(slug);
        const name = shown === undefined ? slug : saidTitle(shown);
        // In a chat the agent sees to its name and picture.
        const offer =
          inChat || way !== undefined ? undefined : accountOffer(shown);
        toast.success(`Connected ${name}`, {
          ...(offer !== undefined && {
            action: {
              label: offer,
              onClick: () => {
                openEditAccount(base);
              },
            },
          }),
          description:
            way !== undefined
              ? "Instrument can work in it without opening a tab."
              : offer !== undefined && shown?.isUnnamed
                ? `Name this account to tell it apart from ${othersOf(base, apps.data.apps)}.`
                : "You can use it in your chats.",
          lead: (
            <AppLead
              face={shown?.face}
              icon={shown?.icon}
              name={name}
              site={shown?.site}
            />
          ),
        });
        if (!inChat) {
          // Nobody pressed anything, so the tab up goes there rather than
          // another window coming forward.
          openScreen(`/apps/${base}`, { from: { kind: "app" } });
        }
      } else if (
        // Written since the sign-in started: a second failure in a row is
        // news as much as the first.
        app?.connection?.updatedAt !== from &&
        (status === "declined" ||
          status === "failed" ||
          (status === "needs-sign-in" && app?.connection?.ended === "expired"))
      ) {
        settled.add(slug);
      }
    }
    if (settled.size > 0) {
      setWaiting(
        (current) =>
          new Map([...current].filter(([slug]) => !settled.has(slug))),
      );
    }
  });
  // Once, as a status lands; the opener and names are read then.
  useEffect(() => {
    land();
  }, [waiting, apps.data]);
}
