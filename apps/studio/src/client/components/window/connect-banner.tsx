import { AppLead } from "@/client/components/toast-leads";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import { removeApp } from "@/client/lib/remove-app";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { WINDOW_LAYERS } from "@/client/lib/window-layers";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { type AppList } from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtom, useSetAtom } from "jotai";
import { animate, useReducedMotion } from "motion/react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { SITE_APP_CHIP_ARRIVED } from "./app-chip";
import { isUsableApp, isUsableOnSite } from "./app-website";
import { signsInFirst } from "./apps-home";
import { AppIcon } from "./app-icon";
import { PageStrip } from "./page-strip";
import { signInsDueAtom } from "./use-connect-from-directory";
import { useShowAppPage } from "./use-show-app-page";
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
 * The offer to make beside the apps the workspace has: none for a service it
 * has an app of, connected or not, since adding it would make a second, and
 * no answer until the apps are in.
 */
function offerBeside(
  offer: Offer | null | undefined,
  apps: AppList | undefined,
): Offer | null | undefined {
  if (!offer) {
    return offer;
  }
  if (apps === undefined) {
    return undefined;
  }
  return [...apps.apps, ...apps.commandLines].some(
    ({ service }) => service === offer.slug,
  )
    ? null
    : offer;
}

/**
 * The banner over a page in the web app of a service the directory connects
 * by a sign-in or works on its own site, while the workspace has no app of
 * it: Add puts it in the person's apps by the press, with no chat, the page
 * left where it is, and the strip folds into the address field's app chip
 * while a toast says so, with Undo. Adding records
 * no sign-in: a chat that uses the app looks at its site first. The banner
 * shows on a host once, and again there only after an Add that added
 * nothing or once the app is removed, and goes once the service has an app
 * added some other way, as Not now hides it. The Suggest apps setting turns
 * it off everywhere. Where the service has an app chats can't use here yet,
 * its strip stands in (`WaitingAppStrip`), whatever the setting.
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
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const { mutate: noteShown } = useMutation(
    rpcClient.apps.connectBannerShown.mutationOptions(),
  );
  const answer = offerBeside(asked.data, apps.data);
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
    // Once the host's answer is in, so it never stands in for an Add on its way.
    const isAnswered =
      preferences.data !== undefined && (!isOn || here !== undefined);
    return isAnswered ? <WaitingAppStrip tabId={tabId} url={url} /> : null;
  }
  return <Banner address={url} hide={hide} offer={offer} />;
}

/** The hosts a waiting app's strip was put away on with Not now, by tab. */
const waitingStripsHiddenAtom = atom<ReadonlyMap<string, string>>(new Map());

/**
 * The strip over a page in the web app of a service the person has an app
 * of that chats can't use here yet (`isUsableApp`), such as one connected
 * on another computer or signed out on this one, while no other account of
 * it is ready. Its button opens the app's page beside the tab and, where
 * the page would ask for a sign-in, starts it there in this window's
 * browser (`signInsDueAtom`), so the page sees it through to connected;
 * an app waiting on a key or a go-ahead gets its page, which asks for it.
 * A web app is left out, since the page under the strip already shows
 * whether it is signed in, and so is a service whose app chats work on its
 * site while its sign-in lapsed (`isUsableOnSite`). Not now puts it away on that host in that tab.
 */
function WaitingAppStrip({
  tabId,
  url,
}: {
  tabId: string;
  url: string | undefined;
}) {
  const host = webHostOf(url);
  // Asked once per host the tab comes to, as the add banner is.
  const [askedAt, setAskedAt] = useState(url);
  if (url !== undefined && webHostOf(askedAt) !== host) {
    setAskedAt(url);
  }
  const [hidden, setHidden] = useAtom(waitingStripsHiddenAtom);
  const service = useQuery(
    rpcClient.apps.serviceAt.queryOptions({
      input:
        host !== undefined && askedAt !== undefined
          ? { url: askedAt }
          : skipToken,
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: Infinity,
    }),
  );
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const setSignInsDue = useSetAtom(signInsDueAtom);
  const showAppPage = useShowAppPage();
  const slug = service.data?.slug;
  const ofService = (apps.data?.apps ?? []).filter(
    (app) =>
      slug !== undefined &&
      (app.service ?? app.slug) === slug &&
      app.neverConnected !== true &&
      (app.connectedHere || app.status !== "declined"),
  );
  // An app whose sign-in lapsed while its site works asks for the sign-in
  // where chats need it, never over the site itself.
  const waiting = ofService.some(
    (app) => isUsableApp(app) || isUsableOnSite(app),
  )
    ? undefined
    : ofService.find((app) => app.type !== "web");
  if (
    waiting === undefined ||
    host === undefined ||
    hidden.get(tabId) === host
  ) {
    return null;
  }
  const signsIn = signsInFirst(waiting);
  const isSignedOut =
    waiting.status === "needs-sign-in" &&
    (waiting.connection?.connectedAt !== undefined ||
      waiting.connection?.error !== undefined);
  const action = isSignedOut ? "Reconnect" : "Connect";
  return (
    <PageStrip
      actions={
        <>
          <Button
            className="min-w-16"
            onClick={() => {
              if (signsIn) {
                setSignInsDue((current) =>
                  new Map(current).set(waiting.slug, "app"),
                );
              }
              showAppPage(waiting.slug);
            }}
            size="xs"
            variant="brand"
          >
            {action}
          </Button>
          <Button
            onClick={() => {
              setHidden((current) => new Map(current).set(tabId, host));
            }}
            size="xs"
            variant="ghost-muted"
          >
            Not now
          </Button>
        </>
      }
      icon={
        <span className="flex shrink-0">
          <AppIcon
            className="size-4.5 rounded-[4px] p-0"
            icon={waiting.icon}
            name={waiting.name}
            site={waiting.site}
          />
        </span>
      }
    >
      <OfferLine
        sentence={
          isSignedOut
            ? `Reconnect ${waiting.name} to use it in your chats`
            : `Connect ${waiting.name} to use it in your chats`
        }
        short={
          isSignedOut ? `Reconnect ${waiting.name}` : `Connect ${waiting.name}`
        }
      />
    </PageStrip>
  );
}

/** What the banner and the site card offer for a service on its own site. */
export function addOfferLine(name: string): string {
  return `Add ${name} to your ${APP_NAME} apps to use it in your chats`;
}

/**
 * Add for a service the directory works on the page the person is on: sets
 * it up there and puts it in the person's apps by the press, with no chat,
 * the page left where it is, and records no sign-in. For the banner over the
 * page and the page's site card. `onAdded` runs with the added app's slug,
 * and `onFailed` when the press adds nothing.
 */
export function useAddOnSite(
  offer: Pick<Offer, "name" | "signInKind" | "slug">,
  /** The page the person is on, which the app is set up at where it is their own address of the service. */
  address: string | undefined,
  {
    onAdded,
    onFailed,
  }: { onAdded?: (slug: string) => void; onFailed?: () => void } = {},
) {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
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
    rpcClient.workspace.apps.setUp.mutationOptions({
      onError: (error) => {
        onFailed?.();
        toast.error(`Couldn’t add ${offer.name}`, { cause: error });
      },
      onSuccess: (result) => {
        if (result.kind === "set-up") {
          onAdded?.(result.slug);
        } else {
          onFailed?.();
          toast.error(`Couldn’t add ${offer.name}`);
        }
      },
    }),
  );
  return {
    add: () => {
      setUp.mutate({
        add: true,
        address,
        slug: offer.slug,
        ...(onSite && { way: "site" }),
      });
    },
    busy: setUp.isPending,
    isAdded: isAdded === true,
  };
}

/** How long Add shows its check before the strip leaves, in seconds. */
const CHECK_S = 0.2;
/** How long the strip takes to fold away, and its icon to reach the chip. */
const FOLD_S = 0.35;
const FOLD_EASE = [0.2, 0, 0, 1] as const;

/**
 * The address field's app chip beside the strip: the nearest one above it,
 * which is its own tab's, as the strip and the field share the tab's head.
 */
function chipBeside(strip: HTMLElement): HTMLElement | null {
  for (
    let above = strip.parentElement;
    above !== null;
    above = above.parentElement
  ) {
    const chip = above.querySelector<HTMLElement>("[data-site-app-chip]");
    if (chip !== null) {
      return chip;
    }
  }
  return null;
}

/**
 * Folds the strip away while a copy of its icon flies into the address
 * field's app chip, which then glows once, so the eye follows the app to
 * where it now lives, after `delay` seconds. `done` runs once the icon has
 * landed.
 */
async function foldIntoChip(
  strip: HTMLElement,
  icon: HTMLElement,
  delay: number,
  done: () => void,
) {
  const chip = chipBeside(strip);
  const target = chip?.firstElementChild?.getBoundingClientRect();
  const from = icon.getBoundingClientRect();
  const fold = animate(
    strip,
    { borderBottomWidth: 0, height: 0, opacity: 0 },
    { delay, duration: FOLD_S, ease: FOLD_EASE },
  );
  if (chip == null || target === undefined || from.width === 0) {
    await fold;
    done();
    return;
  }
  const flier = icon.cloneNode(true);
  if (!(flier instanceof HTMLElement)) {
    await fold;
    done();
    return;
  }
  Object.assign(flier.style, {
    height: `${from.height}px`,
    left: `${from.left}px`,
    margin: "0",
    pointerEvents: "none",
    position: "fixed",
    top: `${from.top}px`,
    width: `${from.width}px`,
    zIndex: String(WINDOW_LAYERS.menu),
  });
  document.body.append(flier);
  const x = target.left + target.width / 2 - (from.left + from.width / 2);
  const y = target.top + target.height / 2 - (from.top + from.height / 2);
  await animate(
    flier,
    { scale: [1, 1.15, target.width / from.width], x: [0, x], y: [0, y] },
    { delay, duration: FOLD_S, ease: FOLD_EASE },
  );
  flier.remove();
  // Its icon's pop ends too, and bubbles up: only the chip's own flash ends
  // the arrival.
  const arrived = (event: AnimationEvent) => {
    if (event.target === chip) {
      chip.removeAttribute(SITE_APP_CHIP_ARRIVED);
      chip.removeEventListener("animationend", arrived);
    }
  };
  chip.addEventListener("animationend", arrived);
  chip.setAttribute(SITE_APP_CHIP_ARRIVED, "");
  done();
}

function Banner({
  address,
  hide,
  offer,
}: {
  address: string | undefined;
  hide: () => void;
  offer: Offer;
}) {
  const { mutate: noteFailed } = useMutation(
    rpcClient.apps.connectBannerFailed.mutationOptions(),
  );
  const stripRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);
  const pressedAt = useRef(0);
  const [isPressed, setPressed] = useState(false);
  const isReduced = useReducedMotion() === true;
  // Added, the strip leaves and a toast says so, with Undo: the strip
  // doesn't come back on this tab, and the chip's card still offers Add.
  const leave = (slug: string) => {
    const said = () => {
      toast("Added to your apps", {
        lead: <AppLead icon={offer.icon} name={offer.name} site={offer.site} />,
        line: offer.name,
        action: {
          label: UNDO_LABEL,
          onClick: () => {
            removeApp({ slug }).catch((error: unknown) => {
              toast.error(`Couldn’t remove ${offer.name}`, { cause: error });
            });
          },
        },
      });
    };
    const strip = stripRef.current;
    const icon = iconRef.current;
    if (isReduced || strip === null || icon === null) {
      hide();
      said();
      return;
    }
    const shown = (performance.now() - pressedAt.current) / 1000;
    void foldIntoChip(strip, icon, Math.max(0, CHECK_S - shown), () => {
      hide();
      said();
    });
  };
  const { add, busy, isAdded } = useAddOnSite(offer, address, {
    onAdded: leave,
    onFailed: () => {
      setPressed(false);
      noteFailed({ host: offer.host });
    },
  });
  const press = () => {
    pressedAt.current = performance.now();
    setPressed(true);
    add();
  };
  // On an AI service's site Add could also mean its plan, so while the
  // plan isn't connected Add opens a card with the website and the plan.
  const plan = planOfApp(offer);
  const plans = useConnectedPlans();
  const [isAsking, setAsking] = useState(false);

  if (!isPressed && isAdded) {
    return null;
  }
  const addLabel = isPressed ? (
    <CheckIcon aria-label="Added" className="size-3.5" weight="bold" />
  ) : (
    "Add"
  );
  return (
    <PageStrip
      actions={
        <>
          {plan !== undefined && plans?.[plan] !== true && !isPressed ? (
            <Popover onOpenChange={setAsking} open={isAsking}>
              <PopoverTrigger asChild>
                <Button className="min-w-16" size="xs" variant="brand">
                  Add
                </Button>
              </PopoverTrigger>
              <PopoverContent align="center" className="w-90 p-0">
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
                        press();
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
              disabled={busy && !isPressed}
              onClick={isPressed ? undefined : press}
              size="xs"
              variant="brand"
            >
              {addLabel}
            </Button>
          )}
          <Button
            disabled={isPressed}
            onClick={hide}
            size="xs"
            variant="ghost-muted"
          >
            Not now
          </Button>
        </>
      }
      icon={
        <span className="flex shrink-0" ref={iconRef}>
          <AppIcon
            className="size-4.5 rounded-[4px] p-0"
            icon={offer.icon}
            name={offer.name}
            site={offer.site}
          />
        </span>
      }
      ref={stripRef}
    >
      <OfferLine
        sentence={addOfferLine(offer.name)}
        short={`Add ${offer.name} to your apps`}
      />
    </PageStrip>
  );
}

/**
 * The strip's words, always on one line: the whole sentence where it fits,
 * and only its short form ("Add <name> to your apps") where it doesn't, so
 * no sentence is cut short.
 * The sentence stays laid out, unseen, while the short line shows, so the
 * strip knows when it fits again. It is measured against the room the strip
 * has for words, since their own slot is only as wide as what it shows.
 */
function OfferLine({ sentence, short }: { sentence: string; short: string }) {
  const [whole, setWhole] = useState<HTMLSpanElement | null>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const slot = whole?.parentElement;
    const row = slot?.parentElement;
    if (!whole || !slot || !row) {
      return;
    }
    const measure = () => {
      const first = row.firstElementChild?.getBoundingClientRect();
      const last = row.lastElementChild?.getBoundingClientRect();
      if (first === undefined || last === undefined) {
        return;
      }
      const spare =
        row.getBoundingClientRect().width - (last.right - first.left);
      const room = slot.getBoundingClientRect().width + spare;
      // Half a pixel for the rounding of the widths added up.
      setFits(whole.getBoundingClientRect().width <= room + 0.5);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(whole);
    return () => {
      observer.disconnect();
    };
  }, [whole]);
  return (
    <>
      <span
        aria-hidden={fits ? undefined : true}
        className={fits ? undefined : "invisible absolute"}
        ref={setWhole}
      >
        {sentence}
      </span>
      {fits ? null : <span>{short}</span>}
    </>
  );
}
