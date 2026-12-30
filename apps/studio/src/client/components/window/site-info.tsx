import { DefaultButton } from "@/client/components/ui/answer-buttons";
import { displayLocale } from "@/client/lib/display-locale";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import {
  contentOfAddress,
  useContentDrag,
} from "@/client/components/window/drag/content-drag";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import {
  pageConnection,
  type PageConnection,
} from "@/client/lib/page-connection";
import { fingerprintHex } from "@/client/lib/certificate-fingerprint";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { withoutWww } from "@instrument-org/shared";
import {
  isWebAppAddress,
  SITE_SIGN_IN_WORDS,
} from "@instrument-org/workspace/client";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CertificateIcon } from "@phosphor-icons/react/Certificate";
import { CookieIcon } from "@phosphor-icons/react/Cookie";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { LockSimpleIcon } from "@phosphor-icons/react/LockSimple";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/SlidersHorizontal";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtom, useSetAtom } from "jotai";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type ComponentType,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { type AccountFace, AccountIcon } from "./account-mark";
import { AppIcon } from "./app-icon";
import { WindowContext } from "./context";
import { appsOfPage } from "@/shared/app-visits";
import { useAppsBySlug } from "./apps-by-slug";
import {
  isUncheckedWebApp,
  isUsableApp,
  isUsableOnSite,
  siteHostOf,
} from "./app-website";
import { waitingLine } from "./apps-home";
import { FIELD_CHIP, FIELD_CHIP_PRESSED, SiteAppChip } from "./app-chip";
import { addOfferLine, useAddOnSite } from "./connect-banner";
import { SiteSettings, usePageCaptures } from "./page-capture-mark";
import { LocationSetting, usePageLocations } from "./page-location-mark";
import { useSiteSignIn } from "./site-sign-in";
import { useAppTest } from "./use-app-test";
import { SkillList, useAddSkills, useOfferToShow } from "./skill-offer";
import { useOwnApps } from "./use-own-apps";
import { signInsDueAtom } from "./use-connect-from-directory";
import { useShowAppPage } from "./use-show-app-page";
import { Added, Connected, WebsiteAndPlan } from "./website-and-plan";

type Service = NonNullable<RPCOutput["apps"]["serviceAt"]>;
type OwnApp = ReturnType<typeof useOwnApps>[number];
type Page = "certificate" | "connection" | "main" | "skills";

/**
 * The control at the start of a page's address field and the card it opens
 * about the site, where a browser keeps its page info: the app the site
 * belongs to, or Add for one, the skills the site publishes, the connection and its
 * certificate, the site's cookies, and the camera and microphone once the site has asked
 * for them. An app the
 * person added wears its chip, gray while it can't be used here; a site the
 * directory knows wears the same chip gray; plain http and a certificate let
 * through say Not secure; every other page wears the site controls glyph.
 */
export function SiteInfo({
  onVisit,
  tabId,
  title,
  url,
}: {
  /** Goes to an app address in place, a step Back undoes; with none, an app's page comes up as its own tab. */
  onVisit?: ((href: string) => void) | undefined;
  /** The group's tab the page is in, beside which the site's skills are asked for. */
  tabId?: string | undefined;
  /** The page's title, which its link carries when the button drags it out. */
  title?: string;
  url: string;
}) {
  // The button drags the page's link out, as a browser's site button does;
  // the address beside it is a click that edits it.
  const drag = useContentDrag(contentOfAddress(url, title ?? ""), {
    tab: tabId,
  });
  const [isOpen, setOpen] = useState(false);
  const [page, setPage] = useState<Page>("main");
  const [isDataOpen, setDataOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  // The pressed row leaves with the page it was on, and focus falling to the
  // window would read as the keyboard leaving for the web page, closing the
  // card: the card itself takes focus first.
  const go = (next: Page) => {
    contentRef.current?.focus({ preventScroll: true });
    setPage(next);
  };
  const open = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setPage("main");
    }
  };
  useCloseOnWindowBlur(isOpen, () => {
    open(false);
  });
  const { data: exceptions } = useQuery(
    rpcClient.browser.live.certificateExceptions.experimental_liveOptions(),
  );
  const connection = pageConnection(url, exceptions);
  const parsed = URL.parse(url);
  const isWeb = parsed?.protocol === "https:" || parsed?.protocol === "http:";
  const ownApps = useOwnApps();
  const bySlug = useAppsBySlug();
  const { data: service } = useQuery(
    rpcClient.apps.serviceAt.queryOptions({
      input: isWeb ? { url } : skipToken,
      staleTime: 60_000,
    }),
  );
  const onSite = appsOfPage(url, ownApps);
  // An app signed in to directly is the service's wherever it is known to
  // live, at an address the app itself doesn't name.
  const apps =
    onSite.length > 0
      ? onSite
      : ownApps.filter(
          ({ record }) =>
            service != null &&
            (record?.type === "mcp" || record?.type === "api") &&
            record.service === service.slug,
        );
  const app = apps[0];
  const { data: siteSkillsOffer } = useQuery(
    rpcClient.skillOffers.ofSite.queryOptions({
      input: parsed?.protocol === "https:" ? { url: parsed.origin } : skipToken,
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: Infinity,
    }),
  );
  const siteSkills = useOfferToShow(siteSkillsOffer);
  const addSkills = useAddSkills(tabId);
  const skillCount = siteSkills?.skills?.length ?? 0;
  if (!parsed || !isWeb) {
    return null;
  }
  const offer = app === undefined ? (service ?? undefined) : undefined;
  // A site the directory doesn't list gets the same Add, for a web app of
  // its own, once the directory has answered and only at an address a web app
  // can be set up at.
  const isUnlistedSite =
    app === undefined &&
    service === null &&
    isWebAppAddress(parsed.origin) &&
    connection !== "certificate";
  // An AI service's site connects two things, each on its own: the website
  // and the plan chats here run on.
  const plan = service == null ? undefined : planOfApp(service);
  // Several accounts of one service share its site, and nothing says which
  // the page is signed in to: the chip names the service, usable while any
  // account is, and the card has a box for each.
  const statuses = apps.map((each) =>
    each.record === undefined ||
    isUsableApp(each.record) ||
    isUsableOnSite(each.record)
      ? "connected"
      : each.record.status,
  );
  // Chats work on the site while the app's own sign-in lapsed: the chip
  // wears the badge, and the card offers the sign-in.
  const isBadged =
    apps.some(
      (each) => each.record !== undefined && isUsableOnSite(each.record),
    ) &&
    !apps.some((each) => each.record === undefined || isUsableApp(each.record));
  const status = statuses.includes("connected")
    ? "connected"
    : statuses.every((each) => each === "failed")
      ? "failed"
      : statuses[0];
  const serviceSlug = app?.record?.service;
  const chipName =
    apps.length > 1 && serviceSlug !== undefined
      ? (bySlug.get(serviceSlug)?.name ?? app?.name)
      : app?.name;

  const trigger =
    app !== undefined ? (
      <SiteAppChip
        badged={isBadged}
        faded={status !== "connected"}
        failed={status === "failed"}
        icon={app.icon}
        name={chipName ?? app.name}
        site={app.site}
      />
    ) : offer !== undefined ? (
      // Until the service is added, the chip wears the page's own favicon:
      // the directory's mark would put a service's look on a page the
      // directory only guessed belongs to it.
      <SiteAppChip faded name={offer.name} site={parsed.origin} />
    ) : connection === "insecure" || connection === "certificate" ? (
      <button
        className={cn(
          FIELD_CHIP,
          FIELD_CHIP_PRESSED,
          "gap-1 text-foreground/70",
        )}
        type="button"
      >
        <WarningIcon className="size-3.5" />
        Not secure
      </button>
    ) : (
      <button
        aria-label="View site information"
        className="-ml-1.5 grid size-6 shrink-0 cursor-default place-items-center rounded-full text-foreground/60 hover:bg-foreground/8 hover:text-foreground data-[state=open]:bg-foreground/8"
        type="button"
      >
        {connection === "local" ? (
          <InfoIcon className="size-3.5" />
        ) : (
          <SlidersHorizontalIcon className="size-3.5" />
        )}
      </button>
    );

  const back = () => {
    go("main");
  };
  return (
    <>
      <Popover onOpenChange={open} open={isOpen}>
        <PopoverTrigger asChild {...drag}>
          {trigger}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-88 p-0 text-sm"
          ref={contentRef}
        >
          {page === "main" ? (
            <>
              <p className="truncate px-4 pt-3 pb-2 font-medium">
                {withoutWww(parsed.hostname)}
              </p>
              {plan !== undefined && service != null ? (
                <WebsiteAndPlanBox
                  apps={apps}
                  onDone={() => {
                    open(false);
                  }}
                  onVisit={onVisit}
                  provider={plan}
                  service={service}
                  url={url}
                />
              ) : (
                <>
                  {apps.map((each) => (
                    <AppBox
                      app={each}
                      benefit={service?.benefit}
                      isOneOfSeveral={apps.length > 1}
                      key={each.slug}
                      onDone={() => {
                        open(false);
                      }}
                      onVisit={onVisit}
                    />
                  ))}
                  {offer !== undefined && <OfferBox offer={offer} url={url} />}
                  {isUnlistedSite && (
                    <SiteOfferBox origin={parsed.origin} url={url} />
                  )}
                </>
              )}
              <ConnectionWarning connection={connection} host={parsed.host} />
              <div className="px-1.5 pb-1.5">
                {siteSkills != null &&
                  skillCount > 0 &&
                  addSkills !== undefined && (
                    <Row
                      Icon={CubeIcon}
                      label={skillsLine(skillCount)}
                      onClick={() => {
                        go("skills");
                      }}
                    />
                  )}
                {connection === "secure" && parsed.protocol === "https:" && (
                  <Row
                    Icon={LockSimpleIcon}
                    label="Connection is secure"
                    onClick={() => {
                      go("connection");
                    }}
                  />
                )}
                {connection === "certificate" && (
                  <Row
                    Icon={CertificateIcon}
                    label="Certificate is not valid"
                    onClick={() => {
                      go("certificate");
                    }}
                  />
                )}
                <CookiesRow
                  onClick={() => {
                    open(false);
                    setDataOpen(true);
                  }}
                  url={url}
                />
              </div>
              <AskedRows origin={parsed.origin} />
            </>
          ) : page === "skills" ? (
            <>
              <SubpageHead onBack={back} title={skillsLine(skillCount)} />
              {siteSkills != null && addSkills !== undefined && (
                <SkillList
                  offer={siteSkills}
                  onAdd={(chosen) => {
                    open(false);
                    addSkills(chosen);
                  }}
                />
              )}
            </>
          ) : page === "connection" ? (
            <>
              <SubpageHead onBack={back} title="Connection is secure" />
              <p className="px-4 pb-3 text-muted-foreground">
                Passwords, card numbers and anything else you send this site are
                encrypted.
              </p>
              <div className="px-1.5 pb-1.5">
                <Row
                  Icon={CertificateIcon}
                  label="Certificate is valid"
                  onClick={() => {
                    go("certificate");
                  }}
                />
              </div>
            </>
          ) : (
            <CertificatePage
              hostname={parsed.hostname}
              onBack={() => {
                go(connection === "certificate" ? "main" : "connection");
              }}
            />
          )}
        </PopoverContent>
      </Popover>
      {skillCount > 0 && addSkills !== undefined && (
        <SkillsFlash
          count={skillCount}
          key={parsed.origin}
          onOpen={() => {
            open(true);
          }}
          origin={parsed.origin}
        />
      )}
      <Dialog onOpenChange={setDataOpen} open={isDataOpen}>
        {isDataOpen && (
          <SiteDataDialog
            appName={app === undefined ? undefined : chipName}
            onDone={() => {
              setDataOpen(false);
            }}
            url={url}
          />
        )}
      </Dialog>
    </>
  );
}

function skillsLine(count: number) {
  return count === 1
    ? "1 skill from this site"
    : `${count} skills from this site`;
}

/** The sites whose skills count has shown beside the address in this window. */
const skillsFlashedAtom = atom<ReadonlySet<string>>(new Set<string>());
/** How long the skills count stays beside the address, in milliseconds. */
const SKILLS_FLASH_MS = 4_000;

/**
 * The count of a site's skills, shown beside the address for a moment the
 * first time the window lands on the site, so a site that publishes skills
 * says so once without a strip over the page. Pressing it opens the site
 * card, where its row adds them.
 */
function SkillsFlash({
  count,
  onOpen,
  origin,
}: {
  count: number;
  onOpen: () => void;
  origin: string;
}) {
  const [flashed, setFlashed] = useAtom(skillsFlashedAtom);
  const [isShown, setShown] = useState(() => !flashed.has(origin));
  const isReduced = useReducedMotion() === true;
  useEffect(() => {
    if (!isShown) {
      return;
    }
    setFlashed((current) => new Set(current).add(origin));
    const timer = setTimeout(() => {
      setShown(false);
    }, SKILLS_FLASH_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isShown, origin, setFlashed]);
  return (
    <AnimatePresence initial={!isReduced}>
      {isShown && (
        <motion.span
          animate={{ opacity: 1, width: "auto" }}
          className="flex shrink-0 overflow-hidden"
          exit={{ opacity: 0, width: 0 }}
          initial={{ opacity: 0, width: 0 }}
          transition={{ duration: isReduced ? 0 : 0.3, ease: [0.2, 0, 0, 1] }}
        >
          <button
            className="mr-2 flex cursor-default items-center gap-1 rounded-full bg-foreground/8 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground/80 hover:bg-foreground/12"
            onClick={onOpen}
            type="button"
          >
            <CubeIcon className="size-3" />
            {count === 1 ? "1 skill" : `${count} skills`}
          </button>
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** One row of the card that opens a page or dialog of its own, with what it would show at its end. */
function Row({
  Icon,
  disabled = false,
  end,
  label,
  onClick,
}: {
  Icon: ComponentType<{ className?: string }>;
  disabled?: boolean;
  end?: string | undefined;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className="flex h-9 w-full cursor-default items-center gap-3 rounded-md px-2.5 text-left enabled:hover:bg-foreground/6"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {end !== undefined && (
        <span className="shrink-0 text-muted-foreground">{end}</span>
      )}
      {!disabled && (
        <CaretRightIcon className="size-3 shrink-0 text-muted-foreground/70" />
      )}
    </button>
  );
}

function SubpageHead({ onBack, title }: { onBack: () => void; title: string }) {
  return (
    <div className="flex items-center gap-1.5 px-2 pt-2 pb-1">
      <Button aria-label="Back" onClick={onBack} size="icon-sm" variant="ghost">
        <CaretLeftIcon />
      </Button>
      <span className="font-medium">{title}</span>
    </div>
  );
}

/** The app's own box: what it is, where it stands, and what it needs. */
function AppBox({
  app,
  benefit,
  isOneOfSeveral,
  onDone,
  onVisit,
}: {
  app: OwnApp;
  benefit: string | undefined;
  /** Whether other accounts are on the site, so pressing the box opens this one. */
  isOneOfSeveral: boolean;
  onDone: () => void;
  onVisit: ((href: string) => void) | undefined;
}) {
  const record = app.record;
  // The service's name over the account's on a line of its own, since the
  // tab's "Gmail · name@example.com" leaves no room beside the buttons.
  const name = record?.name ?? app.name;
  const test = useAppTest(name);
  const signIn = useSiteSignIn({
    askedIn: undefined,
    name,
    slug: app.slug,
  });
  const showAppPage = useShowAppPage();
  const openPage = useContext(WindowContext)?.openPage;
  const { opensAt } = app;
  const setSignInsDue = useSetAtom(signInsDueAtom);
  const status =
    record === undefined || record.connectedHere ? "connected" : record.status;
  const isUnchecked = record !== undefined && isUncheckedWebApp(record);
  const isOnSite = record !== undefined && isUsableOnSite(record);
  const needsSignInHere =
    status === "needs-sign-in" && record?.type === "web" && !isUnchecked;
  return (
    <ServiceBox
      face={app.face}
      icon={app.icon}
      onOpen={
        isOneOfSeveral && opensAt !== undefined && openPage !== undefined
          ? () => {
              onDone();
              openPage(opensAt);
            }
          : undefined
      }
      line={
        needsSignInHere
          ? benefit === undefined
            ? `Sign in on this page to use ${name} in chats.`
            : `Sign in to ${benefit}.`
          : isOnSite
            ? `Chats use ${siteHostOf(app)} until you sign in again.`
            : undefined
      }
      name={
        isOneOfSeveral || record?.look.name !== undefined
          ? (record?.look.name ?? name)
          : name
      }
      site={app.site}
      status={[
        record?.account,
        status === "connected" || record === undefined
          ? "Connected"
          : isUnchecked
            ? "Added"
            : isOnSite
              ? "Using the website"
              : needsSignInHere
                ? "Signed out"
                : waitingLine(record),
      ]
        .filter((part) => part !== undefined)
        .join(" · ")}
    >
      <ManageButton
        onDone={onDone}
        onVisit={onVisit}
        size="sm"
        slug={app.slug}
      />
      {needsSignInHere && signIn.canOpen ? (
        signIn.isWaiting ? (
          <Button
            disabled={signIn.isDonePending}
            onClick={signIn.done}
            size="sm"
            variant="brand"
          >
            {SITE_SIGN_IN_WORDS.done}
          </Button>
        ) : (
          <Button
            onClick={() => {
              onDone();
              signIn.open();
            }}
            size="sm"
            variant="brand"
          >
            {SITE_SIGN_IN_WORDS.signIn}
          </Button>
        )
      ) : isOnSite ? (
        <Button
          onClick={() => {
            onDone();
            setSignInsDue((current) => new Map(current).set(app.slug, "app"));
            showAppPage(app.slug);
          }}
          size="sm"
          variant="outline"
        >
          Sign in again
        </Button>
      ) : status === "failed" ? (
        <Button
          disabled={test.isPending}
          onClick={() => {
            test.mutate({ slug: app.slug });
          }}
          size="sm"
          variant="brand"
        >
          {test.isPending ? "Trying…" : "Try again"}
        </Button>
      ) : null}
    </ServiceBox>
  );
}

/** Opens an app's page, in place where the card can go to it. */
function ManageButton({
  onDone,
  onVisit,
  size,
  slug,
}: {
  onDone: () => void;
  onVisit: ((href: string) => void) | undefined;
  size: "sm" | "xs";
  slug: string;
}) {
  const showAppPage = useShowAppPage();
  return (
    <Button
      onClick={() => {
        onDone();
        if (onVisit) {
          onVisit(`/apps/${slug}`);
        } else {
          showAppPage(slug);
        }
      }}
      size={size}
      variant="outline"
    >
      Manage
    </Button>
  );
}

/**
 * An AI service's site: its website, connected, added, waiting on something (which
 * its page sorts out), or Add; and its plan, with its own sign-in.
 */
function WebsiteAndPlanBox({
  apps,
  onDone,
  onVisit,
  provider,
  service,
  url,
}: {
  apps: OwnApp[];
  onDone: () => void;
  onVisit: ((href: string) => void) | undefined;
  provider: PlanProvider;
  service: Service;
  url: string;
}) {
  const { add, busy } = useAddOnSite(service, url);
  // A plan alone has no record; of several accounts, one connected speaks
  // for the website, else one added.
  const records = apps.flatMap((each) =>
    each.record === undefined ? [] : [each.record],
  );
  const record =
    records.find((each) => each.status === "connected") ??
    records.find((each) => isUncheckedWebApp(each)) ??
    records[0];
  return (
    <div className="mx-3 mb-2 overflow-hidden rounded-lg border border-border">
      <WebsiteAndPlan
        benefit={service.benefit}
        name={service.name}
        onSignIn={onDone}
        provider={provider}
        website={
          record === undefined ? (
            <Button
              className="min-w-16"
              disabled={busy}
              onClick={add}
              size="xs"
              variant="brand"
            >
              Add
            </Button>
          ) : record.status === "connected" ? (
            <Connected />
          ) : isUncheckedWebApp(record) ? (
            <Added />
          ) : (
            <ManageButton
              onDone={onDone}
              onVisit={onVisit}
              size="xs"
              slug={record.slug}
            />
          )
        }
      />
    </div>
  );
}

/** A service the directory works on this site that the person hasn't added: the banner's offer, with no Not now. */
function OfferBox({ offer, url }: { offer: Service; url: string }) {
  const { add, busy } = useAddOnSite(offer, url);
  return (
    <ServiceBox
      icon={offer.icon}
      line={`${addOfferLine(offer.name)}.`}
      name={offer.name}
      site={offer.site}
      status="Not added"
    >
      <Button disabled={busy} onClick={add} size="sm" variant="brand">
        Add
      </Button>
    </ServiceBox>
  );
}

/**
 * A site the directory doesn't list: the offer's box, named and drawn from
 * the site itself, whose Add makes the site a web app in the person's apps
 * by the press. Once added, the app's own box takes its place.
 */
function SiteOfferBox({ origin, url }: { origin: string; url: string }) {
  const { data: name } = useQuery(
    rpcClient.apps.siteNameAt.queryOptions({ input: { url } }),
  );
  const add = useMutation(
    rpcClient.workspace.apps.addSite.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t add ${name ?? "this site"}`, { cause: error });
      },
    }),
  );
  if (name === undefined) {
    return null;
  }
  return (
    <ServiceBox
      icon={undefined}
      line={`Add ${name} to your apps so chats can work in it while you’re signed in.`}
      name={name}
      site={origin}
      status="Not added"
    >
      <Button
        disabled={add.isPending || add.isSuccess}
        onClick={() => {
          add.mutate({ name, url });
        }}
        size="sm"
        variant="brand"
      >
        Add
      </Button>
    </ServiceBox>
  );
}

function ServiceBox({
  children,
  face,
  icon,
  line,
  name,
  onOpen,
  site,
  status,
}: {
  children: ReactNode;
  face?: AccountFace | undefined;
  icon: string | undefined;
  line: string | undefined;
  name: string;
  /** A press anywhere on the box but its buttons. */
  onOpen?: (() => void) | undefined;
  site: string | undefined;
  status: string;
}) {
  return (
    <div
      className={cn(
        "relative mx-3 mb-2 rounded-lg border border-border p-2.5",
        onOpen && "hover:bg-foreground/3",
      )}
    >
      <div className="flex items-center gap-2.5">
        <AccountIcon face={face} reach={4} size={14}>
          <AppIcon
            className="size-6.5 p-0.5"
            icon={icon}
            name={name}
            site={site}
          />
        </AccountIcon>
        <div className="min-w-0 flex-1">
          {onOpen === undefined ? (
            <p className="truncate font-medium">{name}</p>
          ) : (
            // Laid over the whole box, under its buttons.
            <button
              className="block max-w-full cursor-default truncate text-left font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:inset-ring-3 focus-visible:after:inset-ring-ring/50"
              onClick={onOpen}
              type="button"
            >
              {name}
            </button>
          )}
          <p className="truncate text-xs text-muted-foreground">{status}</p>
        </div>
        <div className="relative flex shrink-0 items-center gap-1.5">
          {children}
        </div>
      </div>
      {line !== undefined && (
        <p className="pt-2 text-[13px] text-muted-foreground">{line}</p>
      )}
    </div>
  );
}

/** What the card says first on a page whose connection isn't secure, in Chromium's words. */
function ConnectionWarning({
  connection,
  host,
}: {
  connection: PageConnection;
  host: string;
}) {
  const reenable = useMutation(
    rpcClient.browser.reenableCertificateWarnings.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t re-enable warnings", { cause: error });
      },
    }),
  );
  if (connection === "secure") {
    return null;
  }
  return (
    <div className="flex gap-2.5 px-4 pb-3">
      {connection === "local" ? (
        <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      ) : (
        <WarningIcon className="mt-0.5 size-4 shrink-0 text-warning-700" />
      )}
      <div className="min-w-0">
        <p className="font-medium">
          {connection === "certificate"
            ? "Your connection to this site is not secure"
            : "Connection isn’t secure"}
        </p>
        {connection !== "local" && (
          <p className="mt-1 text-[13px] text-muted-foreground">
            {connection === "certificate"
              ? "You chose to continue even though this site’s certificate isn’t valid, so someone could be pretending to be it."
              : "Others on your network could see what you type here, so don’t enter passwords or card numbers."}
          </p>
        )}
        {connection === "certificate" && (
          <Button
            className="mt-2.5"
            disabled={reenable.isPending}
            onClick={() => {
              reenable.mutate({ host });
            }}
            size="sm"
            variant="outline"
          >
            Re-enable warnings
          </Button>
        )}
      </div>
    </div>
  );
}

function CertificatePage({
  hostname,
  onBack,
}: {
  hostname: string;
  onBack: () => void;
}) {
  const { data: certificate } = useQuery(
    rpcClient.browser.certificateOf.queryOptions({ input: { hostname } }),
  );
  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(displayLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  return (
    <>
      <SubpageHead onBack={onBack} title="Certificate" />
      {certificate === null ? (
        <p className="px-4 pb-3 text-muted-foreground">
          Reload the page to see its certificate.
        </p>
      ) : certificate === undefined ? (
        <div className="h-24" />
      ) : (
        <dl className="px-4 pb-3">
          <Detail label="Issued to">{certificate.issuedTo}</Detail>
          <Detail label="Issued by">{certificate.issuedBy}</Detail>
          <Detail label="Valid">
            {date(certificate.validStart)} to {date(certificate.validExpiry)}
          </Detail>
          <Detail label="SHA-256 fingerprint">
            <span className="font-mono text-xs break-normal">
              {fingerprintHex(certificate.fingerprint)}
            </span>
          </Detail>
        </dl>
      )}
    </>
  );
}

function Detail({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="py-1.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-all">{children}</dd>
    </div>
  );
}

function cookiesLine(count: number) {
  return count === 1 ? "1 cookie" : `${count} cookies`;
}

/**
 * The site's cookies, counted on the card's row, which opens the dialog that
 * deletes them; with none there is nothing to open.
 */
function CookiesRow({ onClick, url }: { onClick: () => void; url: string }) {
  const { data } = useQuery(
    rpcClient.browsingData.site.queryOptions({ input: { url } }),
  );
  return (
    <Row
      Icon={CookieIcon}
      disabled={data?.cookies === 0}
      end={
        data == null
          ? undefined
          : data.cookies === 0
            ? "None"
            : cookiesLine(data.cookies)
      }
      label="Cookies and site data"
      onClick={onClick}
    />
  );
}

/**
 * What the page's site saves on this computer, why, and a trash button that
 * deletes it, which also signs out an app the site signed in: the line under
 * it says so before and after.
 */
function SiteDataDialog({
  appName,
  onDone,
  url,
}: {
  /** The app this site signs in, which deleting signs out. */
  appName: string | undefined;
  onDone: () => void;
  url: string;
}) {
  const site = useQuery(
    rpcClient.browsingData.site.queryOptions({ input: { url } }),
  );
  const remove = useMutation(
    rpcClient.browsingData.deleteSite.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t delete site data", { cause: error });
      },
      onSuccess: () => {
        void site.refetch();
      },
    }),
  );
  const data = site.data;
  const signedOutOf = appName ?? data?.site;
  return (
    <DialogContent aria-describedby={undefined} maxWidth="26rem">
      <DialogTitle>Cookies and site data</DialogTitle>
      <DialogBody>
        {data && (
          <>
            <p className="text-muted-foreground">
              {data.site} saves these on {osConventions().thisComputer} to keep
              you signed in and remember things like your cart.
            </p>
            <div className="mt-2 flex items-center gap-3 rounded-md py-1">
              <div className="min-w-0 flex-1">
                <p className="truncate">{data.site}</p>
                <p className="text-xs text-muted-foreground">
                  {data.cookies === 0
                    ? "No cookies"
                    : `${cookiesLine(data.cookies)} and other site data`}
                </p>
              </div>
              <Button
                aria-label={`Delete data for ${data.site}`}
                disabled={remove.isPending || data.cookies === 0}
                onClick={() => {
                  remove.mutate({ url });
                }}
                size="icon-sm"
                variant="ghost"
              >
                <TrashIcon />
              </Button>
            </div>
            {remove.isSuccess ? (
              <p className="mt-1 text-xs text-muted-foreground">
                You’re signed out of {signedOutOf}.
              </p>
            ) : (
              data.cookies > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {appName === undefined
                    ? `Deleting them signs you out of ${data.site}.`
                    : `Deleting them signs you out of ${appName}, here and in chats.`}
                </p>
              )
            )}
          </>
        )}
      </DialogBody>
      <DialogFooter>
        <DefaultButton variant="default" onClick={onDone}>
          Done
        </DefaultButton>
      </DialogFooter>
    </DialogContent>
  );
}

/**
 * Camera, microphone and location, once the page's site has asked for them:
 * what the site gets of each, the choice its ask saves.
 */
function AskedRows({ origin }: { origin: string }) {
  const capture = usePageCaptures().find((page) => page.origin === origin);
  const location = usePageLocations().find((page) => page.origin === origin);
  if (capture === undefined && location === undefined) {
    return null;
  }
  return (
    <div className="border-t border-border px-4 pb-3">
      {capture && (
        <SiteSettings capture={capture} targetId={capture.targetId} />
      )}
      {location && (
        <div className={cn(capture ? "mt-2" : "mt-3")}>
          <LocationSetting location={location} />
        </div>
      )}
    </div>
  );
}
