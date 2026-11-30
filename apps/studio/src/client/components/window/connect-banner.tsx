import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtom, useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { AppIcon } from "./app-icon";
import { signInsWaitingAtom } from "./use-sign-in-landing";

type Offer = NonNullable<RPCOutput["apps"]["connectBannerAt"]>;

/**
 * What each page tab's banner stands at, by tab: the host it was last asked
 * about, and the service offered there, if any, until Not Now hides it. Asked
 * once per host a tab comes to, so the banner stays up as the page moves
 * about its web app and main is asked again only on another host.
 */
const connectBannersAtom = atom<
  ReadonlyMap<string, { hidden: boolean; host: string; offer: Offer | null }>
>(new Map());

/** A page's host, for a page on the web. */
function webHostOf(url: string | undefined): string | undefined {
  const parsed = url === undefined ? null : URL.parse(url);
  return parsed?.protocol === "https:" || parsed?.protocol === "http:"
    ? parsed.hostname
    : undefined;
}

/**
 * The banner over a page in the web app of a service the directory connects
 * by a sign-in or works on its own site, while the workspace has no app of
 * it: Connect sets it up as the Apps page does, with no chat. A service
 * signed in to through its own sign-in page opens that in this tab; one
 * worked on its site is connected by the press, the page left where it is,
 * and the line says what connecting it gets the person. The banner
 * shows on a host once and never again there, whatever the person does, and
 * goes as soon as the app connects, as Not Now hides it and Don't Suggest
 * Apps turns it off everywhere.
 */
export function ConnectBanner({
  onOpen,
  tabId,
  url,
}: {
  /** Opens an address in this tab: the service's sign-in page. */
  onOpen: (url: string) => void;
  tabId: string;
  url: string | undefined;
}) {
  const host = webHostOf(url);
  const [banners, setBanners] = useAtom(connectBannersAtom);
  const kept = banners.get(tabId);
  const here = host !== undefined && kept?.host === host ? kept : undefined;
  const preferences = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const isOn = preferences.data?.suggestApps === true;
  const asked = useQuery(
    rpcClient.apps.connectBannerAt.queryOptions({
      input:
        isOn && url !== undefined && host !== undefined && here === undefined
          ? { url }
          : skipToken,
      gcTime: 0,
      refetchOnWindowFocus: false,
      retry: false,
    }),
  );
  const { mutate: noteShown } = useMutation(
    rpcClient.apps.connectBannerShown.mutationOptions(),
  );
  const answer = asked.data;
  const keep = useEffectEvent((offer: Offer | null) => {
    if (host === undefined || here !== undefined) {
      return;
    }
    setBanners((current) =>
      new Map(current).set(tabId, { hidden: false, host, offer }),
    );
    if (offer !== null) {
      noteShown({ host: offer.host });
    }
  });
  useEffect(() => {
    // Only an answer for the host the tab is on now.
    if (answer !== undefined && (answer === null || answer.host === host)) {
      keep(answer);
    }
  }, [answer, host]);

  const offer = here !== undefined && !here.hidden ? here.offer : null;
  const hide = () => {
    setBanners((current) => {
      const banner = current.get(tabId);
      return banner === undefined
        ? current
        : new Map(current).set(tabId, { ...banner, hidden: true });
    });
  };
  if (!isOn || offer === null) {
    return null;
  }
  return <Banner hide={hide} offer={offer} onOpen={onOpen} />;
}

function Banner({
  hide,
  offer,
  onOpen,
}: {
  hide: () => void;
  offer: Offer;
  onOpen: (url: string) => void;
}) {
  const apps = useQuery(rpcClient.apps.live.list.experimental_liveOptions());
  const setSignInsWaiting = useSetAtom(signInsWaitingAtom);
  // The app Connect set up, once it is there, which its sign-in starts on.
  const [slug, setSlug] = useState<string>();
  const signInStarted = useRef(false);
  const app = apps.data?.apps.find((candidate) => candidate.slug === slug);
  const isConnected = apps.data?.apps.some(
    (candidate) =>
      candidate.service === offer.slug && candidate.status === "connected",
  );
  const turnOff = useMutation(
    rpcClient.preferences.setSuggestApps.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  // A website has no sign-in the app can see end, so pressing Connect on its
  // page is the person's word for it, as Done is on its sign-in bar.
  const isWebsite = offer.signInKind === "web";
  const markSignedIn = useMutation(
    rpcClient.apps.markWebSignedIn.mutationOptions({
      onError: (error) => {
        // The app set up is taken up again by the next press.
        setSlug(undefined);
        toast.error(`Couldn't connect ${offer.name}`, { cause: error });
      },
      onSuccess: () => {
        toast.success(`Connected ${offer.name}`, {
          description: "Instrument can use it in your chats now.",
          icon: (
            <AppIcon
              icon={offer.icon}
              name={offer.name}
              site={offer.site}
              size="sm"
            />
          ),
        });
      },
    }),
  );
  const setUp = useMutation(
    rpcClient.apps.setUp.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t set up ${offer.name}`, { cause: error });
      },
      onSuccess: (result) => {
        if (result.kind === "set-up") {
          setSlug(result.slug);
          if (isWebsite) {
            markSignedIn.mutate({ slug: result.slug });
          }
        } else {
          toast.error(`Couldn’t set up ${offer.name}`);
        }
      },
    }),
  );
  const startOAuth = useMutation(
    rpcClient.apps.startOAuth.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t start signing in", { cause: error });
      },
    }),
  );
  const signIn = () => {
    if (app === undefined) {
      return;
    }
    const from = app.connection?.updatedAt;
    startOAuth.mutate(
      { opensIn: "app", origin: app.credentialOrigin, slug: app.slug },
      {
        onSuccess: (result) => {
          if (result.status === "refused") {
            toast.error(`Couldn’t connect ${offer.name}`);
          } else if (result.status === "started") {
            // The window lands it: a word once it connects, and the app's
            // page, as for a sign-in started on the Apps page.
            setSignInsWaiting((current) =>
              new Map(current).set(app.slug, {
                from,
                inChat: false,
                where: "app",
              }),
            );
            onOpen(result.url);
          }
        },
      },
    );
  };
  // The sign-in starts by itself once, as soon as the app Connect set up is
  // there waiting on it.
  const signInOnce = useEffectEvent(() => {
    if (!signInStarted.current) {
      signInStarted.current = true;
      signIn();
    }
  });
  const needsSignIn = !isWebsite && app?.status === "needs-sign-in";
  useEffect(() => {
    if (needsSignIn) {
      signInOnce();
    }
  }, [needsSignIn]);

  if (isConnected === true) {
    return null;
  }
  // Once the app is set up, another press signs in to it again rather than
  // setting up a second; one with no sign-in has nothing more to press for.
  const canSignInAgain = app?.type !== "web" && app?.authKind === "oauth";
  const busy =
    setUp.isPending ||
    startOAuth.isPending ||
    markSignedIn.isPending ||
    (slug !== undefined && !canSignInAgain);
  return (
    <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-card px-3 text-sm">
      <AppIcon
        className="size-5 rounded-[4px] p-0"
        icon={offer.icon}
        name={offer.name}
        site={offer.site}
      />
      <span className="line-clamp-2 min-w-0 flex-1 leading-tight text-balance">
        {offer.benefit === undefined
          ? `Connect ${offer.name} to use it in your chats`
          : `Connect ${offer.name} so ${APP_NAME} can ${offer.benefit}`}
      </span>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost">
            Not Now
            <CaretDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom">
          <DropdownMenuItem onSelect={hide}>Not Now</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              turnOff.mutate({ enabled: false });
            }}
          >
            Don’t Suggest Apps
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        className="min-w-20"
        disabled={busy}
        onClick={() => {
          if (slug === undefined) {
            setUp.mutate({ slug: offer.slug });
          } else {
            signIn();
          }
        }}
        size="sm"
        variant="brand"
      >
        Connect
      </Button>
    </div>
  );
}
