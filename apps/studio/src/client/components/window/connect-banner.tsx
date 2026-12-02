import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtom } from "jotai";
import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";

import { AppIcon } from "./app-icon";
import { PAGE_STRIP } from "./page-strip";
import { WebsiteAndPlan } from "./website-and-plan";

type Offer = NonNullable<RPCOutput["apps"]["connectBannerAt"]>;

/**
 * What each page tab's banner stands at, by tab: the host it was last asked
 * about, and the service offered there, if any, until Not now hides it. Asked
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
 * it: Connect sets it up on its site and connects it by the press, with no
 * chat, the page left where it is, and the line says what connecting it gets
 * the person. The banner
 * shows on a host once, and again there only after a Connect that connected
 * nothing or once the app is removed, and goes as soon as the app connects,
 * as Not now hides it and Don't Suggest Apps turns it off everywhere.
 */
export function ConnectBanner({
  tabId,
  url,
}: {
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
  return <Banner hide={hide} offer={offer} />;
}

/**
 * Connect for a service the directory works on the page the person is on:
 * sets it up there and connects it by the press, with no chat, the page left
 * where it is. For the banner over the page and the page's site card.
 * `onFailed` runs when the press connects nothing.
 */
export function useConnectOnSite(
  offer: Pick<Offer, "icon" | "name" | "signInKind" | "site" | "slug">,
  { onFailed }: { onFailed?: () => void } = {},
) {
  const apps = useQuery(rpcClient.apps.live.list.experimental_liveOptions());
  // The app Connect set up, once it is there.
  const [slug, setSlug] = useState<string>();
  const isConnected = apps.data?.apps.some(
    (candidate) =>
      candidate.service === offer.slug && candidate.status === "connected",
  );
  // The person is on the service's site, so Connect sets it up there, a
  // service with a direct sign-in included, which its page then offers as
  // an update. The site has no sign-in the app can see end, so the press is
  // the person's word for it, as Done is on its sign-in bar. A server open
  // to all has nothing to sign in to and connects as it is set up.
  const onSite = offer.signInKind !== undefined;
  const markSignedIn = useMutation(
    rpcClient.apps.markWebSignedIn.mutationOptions({
      onError: (error) => {
        // The app set up is taken up again by the next press.
        setSlug(undefined);
        onFailed?.();
        toast.error(`Couldn’t connect ${offer.name}`, { cause: error });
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
        onFailed?.();
        toast.error(`Couldn’t set up ${offer.name}`, { cause: error });
      },
      onSuccess: (result) => {
        if (result.kind === "set-up") {
          setSlug(result.slug);
          if (onSite) {
            markSignedIn.mutate({ slug: result.slug });
          }
        } else {
          onFailed?.();
          toast.error(`Couldn’t set up ${offer.name}`);
        }
      },
    }),
  );

  const busy = setUp.isPending || markSignedIn.isPending || slug !== undefined;
  return {
    busy,
    connect: () => {
      setUp.mutate({ onSite, slug: offer.slug });
    },
    isConnected: isConnected === true,
  };
}

function Banner({ hide, offer }: { hide: () => void; offer: Offer }) {
  const { mutate: noteFailed } = useMutation(
    rpcClient.apps.connectBannerFailed.mutationOptions(),
  );
  const { busy, connect, isConnected } = useConnectOnSite(offer, {
    onFailed: () => {
      noteFailed({ host: offer.host });
    },
  });
  const turnOff = useMutation(
    rpcClient.preferences.setSuggestApps.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  // On an AI service's site Connect could also mean its plan, so while the
  // plan isn't connected Connect opens a card with the website and the plan.
  const plan = planOfApp(offer);
  const plans = useConnectedPlans();
  const [isAsking, setAsking] = useState(false);

  if (isConnected) {
    return null;
  }
  return (
    <div className={PAGE_STRIP}>
      <AppIcon
        className="size-4.5 rounded-[4px] p-0"
        icon={offer.icon}
        name={offer.name}
        site={offer.site}
      />
      <OfferLine
        name={offer.name}
        sentence={
          offer.benefit === undefined
            ? `Connect ${offer.name} to use it in your chats`
            : `Connect ${offer.name} to ${offer.benefit}`
        }
      />
      <div className="flex shrink-0 items-center gap-1.5">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label="More"
              className="size-6 px-0 text-muted-foreground"
              size="xs"
              variant="ghost"
            >
              <DotsThreeIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="bottom">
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
          className="text-muted-foreground"
          onClick={hide}
          size="xs"
          variant="ghost"
        >
          Not now
        </Button>
        {plan !== undefined && plans?.[plan] !== true ? (
          <Popover onOpenChange={setAsking} open={isAsking}>
            <PopoverTrigger asChild>
              <Button className="min-w-16" size="xs" variant="brand">
                Connect
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-90 p-0">
              <WebsiteAndPlan
                benefit={offer.benefit}
                name={offer.name}
                onSignIn={() => {
                  setAsking(false);
                }}
                provider={plan}
                website={
                  <Button
                    className="min-w-16"
                    disabled={busy}
                    onClick={() => {
                      setAsking(false);
                      connect();
                    }}
                    size="xs"
                    variant="brand"
                  >
                    Connect
                  </Button>
                }
              />
            </PopoverContent>
          </Popover>
        ) : (
          <Button
            className="min-w-16"
            disabled={busy}
            onClick={connect}
            size="xs"
            variant="brand"
          >
            Connect
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The strip's words, always on one line: the whole sentence where it fits,
 * and only "Connect <name>" where it doesn't, so no sentence is cut short.
 * The sentence stays laid out, unseen, while the short line shows, so the
 * strip knows when it fits again.
 */
function OfferLine({ name, sentence }: { name: string; sentence: string }) {
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const [whole, setWhole] = useState<HTMLSpanElement | null>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    if (!slot || !whole) {
      return;
    }
    // Both on-screen px under the same zoom, so the zoom cancels out.
    const measure = () => {
      setFits(
        whole.getBoundingClientRect().width <=
          slot.getBoundingClientRect().width,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    observer.observe(whole);
    return () => {
      observer.disconnect();
    };
  }, [slot, whole]);
  return (
    <span className="relative min-w-0 flex-1 truncate" ref={setSlot}>
      <span
        aria-hidden={fits ? undefined : true}
        className={fits ? undefined : "invisible absolute"}
        ref={setWhole}
      >
        {sentence}
      </span>
      {fits ? null : <span>{`Connect ${name}`}</span>}
    </span>
  );
}
