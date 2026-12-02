import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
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
 * it: Add puts it in the person's apps by the press, with no chat, the page
 * left where it is, and the strip then says so with an Undo. Adding records
 * no sign-in: a chat that uses the app looks at its site first. The banner
 * shows on a host once, and again there only after an Add that added
 * nothing or once the app is removed, and goes once the service has an app
 * added some other way, as Not now hides it. The Suggest apps setting turns
 * it off everywhere.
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

/** What the banner and the site card offer for a service on its own site. */
export function addOfferLine(name: string): string {
  return `Add ${name} to your ${APP_NAME} apps to use it in your chats`;
}

/**
 * Add for a service the directory works on the page the person is on: sets
 * it up there and puts it in the person's apps by the press, with no chat,
 * the page left where it is, and records no sign-in. For the banner over the
 * page and the page's site card. `added` is the app this press added, until
 * Undo removes it; `onFailed` runs when the press adds nothing.
 */
export function useAddOnSite(
  offer: Pick<Offer, "name" | "signInKind" | "slug">,
  { onFailed }: { onFailed?: () => void } = {},
) {
  const apps = useQuery(rpcClient.apps.live.list.experimental_liveOptions());
  const [added, setAdded] = useState<string>();
  const isAdded = apps.data?.apps.some(
    (candidate) =>
      candidate.service === offer.slug && candidate.neverConnected !== true,
  );
  // The person is on the service's site, so Add sets it up there, a service
  // with a direct sign-in included, which its page then offers as an
  // update. A server open to all has nothing to sign in to and connects as
  // it is set up.
  const onSite = offer.signInKind !== undefined;
  const setUp = useMutation(
    rpcClient.apps.setUp.mutationOptions({
      onError: (error) => {
        onFailed?.();
        toast.error(`Couldn’t add ${offer.name}`, { cause: error });
      },
      onSuccess: (result) => {
        if (result.kind === "set-up") {
          setAdded(result.slug);
        } else {
          onFailed?.();
          toast.error(`Couldn’t add ${offer.name}`);
        }
      },
    }),
  );
  const remove = useMutation(
    rpcClient.apps.remove.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t remove ${offer.name}`, { cause: error });
      },
      onSuccess: () => {
        setAdded(undefined);
      },
    }),
  );

  return {
    add: () => {
      setUp.mutate({ add: true, onSite, slug: offer.slug });
    },
    added,
    busy: setUp.isPending || remove.isPending,
    isAdded: isAdded === true,
    undo: () => {
      if (added !== undefined) {
        remove.mutate({ slug: added });
      }
    },
  };
}

function Banner({ hide, offer }: { hide: () => void; offer: Offer }) {
  const { mutate: noteFailed } = useMutation(
    rpcClient.apps.connectBannerFailed.mutationOptions(),
  );
  const { add, added, busy, isAdded, undo } = useAddOnSite(offer, {
    onFailed: () => {
      noteFailed({ host: offer.host });
    },
  });
  // On an AI service's site Add could also mean its plan, so while the
  // plan isn't connected Add opens a card with the website and the plan.
  const plan = planOfApp(offer);
  const plans = useConnectedPlans();
  const [isAsking, setAsking] = useState(false);

  if (added === undefined && isAdded) {
    return null;
  }
  const icon = (
    <AppIcon
      className="size-4.5 rounded-[4px] p-0"
      icon={offer.icon}
      name={offer.name}
      site={offer.site}
    />
  );
  if (added !== undefined) {
    return (
      <div className={PAGE_STRIP}>
        {icon}
        <span className="min-w-0 flex-1 truncate">
          {`${offer.name} added to your apps`}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button disabled={busy} onClick={undo} size="xs" variant="outline">
            Undo
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className={PAGE_STRIP}>
      {icon}
      <OfferLine name={offer.name} sentence={addOfferLine(offer.name)} />
      <div className="flex shrink-0 items-center gap-1.5">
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
                Add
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
                      add();
                    }}
                    size="xs"
                    variant="brand"
                  >
                    Add
                  </Button>
                }
              />
            </PopoverContent>
          </Popover>
        ) : (
          <Button
            className="min-w-16"
            disabled={busy}
            onClick={add}
            size="xs"
            variant="brand"
          >
            Add
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The strip's words, always on one line: the whole sentence where it fits,
 * and only "Add <name> to your apps" where it doesn't, so no sentence is
 * cut short.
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
      {fits ? null : <span>{`Add ${name} to your apps`}</span>}
    </span>
  );
}
