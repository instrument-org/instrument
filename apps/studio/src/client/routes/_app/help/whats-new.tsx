import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { displayLocale } from "@/client/lib/display-locale";
import { FeatureCard } from "@/client/components/help/feature-card";
import { ExternalLink } from "@/client/components/external-link";
import { Markdown } from "@/client/components/markdown";
import { Prose } from "@/client/components/prose";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { useRestartToUpdate } from "@/client/components/update-status-indicator";
import { showsAsRestarting } from "@/client/components/use-install-update";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  detailOf,
  planPage,
  type Release,
  versionLabel,
  whatsNewOf,
} from "@/client/lib/release-notes";
import { RELEASE_NOTES_URL } from "@instrument-org/shared";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react/ArrowsClockwise";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { WifiSlashIcon } from "@phosphor-icons/react/WifiSlash";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

export const Route = createFileRoute("/_app/help/whats-new")({
  component: RouteComponent,
  head: () => ({
    meta: [{ title: "What’s new" }],
  }),
  staticData: { tabIcon: "file-text" },
  validateSearch: z.object({
    /** The version an update left, whose successors the page opens on. */
    since: z.string().optional(),
    /** A version to open at, scrolled to and unfolded, as Help's release cards ask. */
    version: z.string().optional(),
  }),
});

/**
 * What each visit to the page left behind, by its history entry: the versions
 * unfolded, and whether the version it opened at was scrolled to. Back to an
 * entry finds them as they were, so the page neither folds what the person
 * opened nor scrolls away from where they were reading.
 */
const visits = new Map<string, { placed: boolean; unfolded: Set<string> }>();

function visitAt(key: string, version: string | undefined) {
  let visit = visits.get(key);
  if (!visit) {
    visit = {
      placed: false,
      unfolded: new Set(version === undefined ? [] : [version]),
    };
    visits.set(key, visit);
  }
  return visit;
}

function RouteComponent() {
  const { since, version } = Route.useSearch();
  const visitKey = useLocation({
    select: (location) => location.state.__TSR_key ?? "",
  });
  const visit = visitAt(visitKey, version);
  /** The version to scroll to: the one asked for, the first time this entry shows. */
  const placing = visit.placed ? undefined : version;
  const releasesQuery = useQuery({
    ...rpcClient.releases.list.queryOptions(),
    // A release whose pictures are on their way is asked about again until
    // they arrive, so the page fills in while it is open.
    refetchInterval: ({ state }) =>
      state.data?.releases.some(
        (release) => whatsNewOf(release, state.dataUpdatedAt)?.waiting,
      )
        ? PICTURES_RECHECK_MS
        : false,
  });
  const { data: appVersion } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  // The staged build stays staged through a check and the install, so its
  // card stays up while a restart works through them.
  const [staged, setStaged] = useState<string>();
  const nextStaged =
    updateState?.type === "downloaded"
      ? updateState.updateInfo?.version
      : updateState?.type === "checking" || updateState?.type === "installing"
        ? staged
        : undefined;
  if (nextStaged !== staged) {
    setStaged(nextStaged);
  }
  const releases = releasesQuery.data?.releases ?? [];
  const plan = planPage(releases, {
    current: appVersion?.version,
    since,
    staged,
  });

  return (
    // The page is worked from its content, which the keys scroll.
    <div
      className="h-full overflow-y-auto scroll-fade-y outline-none select-text"
      {...{ [FOLLOWS_SLIDE]: 768 }}
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-8 @xl/app-content:px-6 @5xl/app-content:px-8 @5xl/app-content:pt-14">
        {/* Check for updates drops under the title when both don't fit. */}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pb-10">
          <h1 className="font-serif text-3xl leading-10 font-normal">
            What’s new
          </h1>
          {staged === undefined && (
            <div {...{ [FOLLOWS_SLIDE]: "end" }}>
              <CheckForUpdates />
            </div>
          )}
        </div>
        {releasesQuery.isLoading ? (
          <LoadingEntries />
        ) : releasesQuery.isError ? (
          <Unavailable
            onRetry={() => {
              void releasesQuery.refetch();
            }}
          />
        ) : releases.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            There are no release notes yet.
          </p>
        ) : (
          <>
            {staged !== undefined && (
              <ReadyToInstall
                notice={
                  updateState?.type === "installing"
                    ? updateState.notice
                    : undefined
                }
                release={plan.staged}
                status={updateState?.type}
                version={staged}
              />
            )}
            {plan.newer.map((release) => (
              <FoldedEntry
                key={release.version}
                opened={release.version === placing}
                release={release}
                unfolded={visit.unfolded.has(release.version)}
                visitKey={visitKey}
              />
            ))}
            {plan.full.map((release) => (
              <Entry
                key={release.version}
                opened={release.version === placing}
                release={release}
                visitKey={visitKey}
                yours={release.version === plan.current}
              />
            ))}
            {plan.fresh && (
              <div className="flex items-center gap-3 pb-4 text-xs text-muted-foreground">
                Before this update
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
            {plan.folded.map((release) => (
              <FoldedEntry
                key={release.version}
                opened={release.version === placing}
                release={release}
                unfolded={visit.unfolded.has(release.version)}
                visitKey={visitKey}
              />
            ))}
            <div className="flex justify-center pt-8">
              <Button asChild size="sm" variant="ghost">
                <ExternalLink href={RELEASE_NOTES_URL}>
                  All release notes
                </ExternalLink>
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** How often a release waiting on its pictures is asked about again. */
const PICTURES_RECHECK_MS = 10 * 60 * 1000;

function releaseDate(publishedAt: string) {
  const date = new Date(publishedAt);
  return date.toLocaleDateString(displayLocale, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== new Date().getFullYear() && {
      year: "numeric",
    }),
  });
}

/**
 * A version's notes: its opening paragraph, the features its What's new
 * section leads with, then the rest of its notes.
 */
function Notes({
  release,
  withFeatures = true,
}: {
  release: Release;
  withFeatures?: boolean;
}) {
  const detail = detailOf(release);
  const { dataUpdatedAt } = useQuery(rpcClient.releases.list.queryOptions());
  const features = withFeatures
    ? (whatsNewOf(release, dataUpdatedAt)?.features ?? [])
    : [];
  return (
    <div className="min-w-0">
      {release.summary && (
        <p className="text-[15px] leading-6">{release.summary}</p>
      )}
      {features.length > 0 && (
        <div className="flex flex-col gap-8 pt-6 pb-4">
          {features.map((feature) => (
            <FeatureCard feature={feature} key={feature.title} />
          ))}
        </div>
      )}
      {detail && (
        <Prose
          className={cn("prose-release-notes", release.summary && "mt-2")}
          headings="session"
          size="sm"
        >
          <Markdown markdown={detail} />
        </Prose>
      )}
    </div>
  );
}

/** How long the version the page opened at is held at the top while the notes above it draw. */
const SETTLE_MS = 2000;

/**
 * Scrolls the element to the top of the page when the page opens at it, and
 * keeps it there while the notes above it finish drawing, until the person
 * scrolls. Done once per history entry, so Back keeps the person's place.
 */
function useScrolledTo<T extends HTMLElement>(
  opened: boolean,
  visitKey: string,
) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    const list = element?.parentElement;
    if (!opened || !element || !list) return;
    const place = () => {
      element.scrollIntoView({ block: "start" });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(list);
    const stop = () => {
      observer.disconnect();
      const visit = visits.get(visitKey);
      if (visit) {
        visit.placed = true;
      }
    };
    const timer = setTimeout(stop, SETTLE_MS);
    window.addEventListener("wheel", stop, { once: true });
    window.addEventListener("keydown", stop, { once: true });
    return () => {
      clearTimeout(timer);
      stop();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [opened, visitKey]);
  return ref;
}

/** One version in full; the one running says so after its date. */
function Entry({
  opened,
  release,
  visitKey,
  yours = false,
}: {
  /** Whether the page opened at this version and scrolls to it. */
  opened: boolean;
  release: Release;
  visitKey: string;
  yours?: boolean;
}) {
  const ref = useScrolledTo<HTMLElement>(opened, visitKey);
  return (
    <section
      ref={ref}
      className="grid gap-x-6 gap-y-2 border-t border-border/60 pt-6 pb-10 first-of-type:border-t-0 first-of-type:pt-0 @xl/app-content:grid-cols-[9.5rem_1fr]"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 self-start @xl/app-content:sticky @xl/app-content:top-4 @xl/app-content:flex-col @xl/app-content:items-start">
        <h2 className="text-base font-semibold">
          {versionLabel(release.version)}
        </h2>
        <div className="text-[13px] text-muted-foreground">
          {releaseDate(release.publishedAt)}
          {yours && " · Your version"}
        </div>
      </div>
      <Notes release={release} />
    </section>
  );
}

/**
 * An older version as its opening line, which a press opens to its notes
 * below and a second press folds again. The version the page opened at
 * starts open, as do the ones the person opened before leaving the page.
 */
function FoldedEntry({
  opened,
  release,
  unfolded,
  visitKey,
}: {
  /** Whether the page opened at this version and scrolls to it. */
  opened: boolean;
  release: Release;
  /** Whether this visit left the version open. */
  unfolded: boolean;
  visitKey: string;
}) {
  const [open, setOpen] = useState(unfolded);
  const ref = useScrolledTo<HTMLDivElement>(opened, visitKey);
  return (
    <div className={cn(open && "pb-8")} ref={ref}>
      <button
        aria-expanded={open}
        className="-mx-3 grid w-[calc(100%+1.5rem)] grid-cols-[1fr_auto] items-baseline gap-6 rounded-lg px-3 py-2.5 text-left hover:bg-foreground/4 @xl/app-content:grid-cols-[9.5rem_1fr_auto]"
        onClick={() => {
          setOpen(!open);
          const shown = visits.get(visitKey)?.unfolded;
          if (open) {
            shown?.delete(release.version);
          } else {
            shown?.add(release.version);
          }
        }}
        type="button"
      >
        <span className="flex items-baseline gap-2">
          <span className="text-sm font-medium whitespace-nowrap">
            {versionLabel(release.version)}
          </span>
          <span className="text-[13px] whitespace-nowrap text-muted-foreground">
            {releaseDate(release.publishedAt)}
          </span>
        </span>
        <span className="hidden truncate text-[13px] text-foreground/75 @xl/app-content:block">
          {open ? "" : (release.summary ?? "")}
        </span>
        <CaretDownIcon
          className={cn(
            "size-3.5 self-center text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div className="pt-1 @xl/app-content:pl-44">
          <Notes release={release} />
        </div>
      )}
    </div>
  );
}

/** A downloaded build, ahead of everything else, with the restart beside it. */
function ReadyToInstall({
  notice,
  release,
  status,
  version,
}: {
  notice: string | undefined;
  release: Release | undefined;
  status: string | undefined;
  version: string;
}) {
  const { restart, restarting } = useRestartToUpdate(status);
  const busy = showsAsRestarting(restarting, status) || status === "installing";
  return (
    <div className="mb-10 flex items-start gap-3 rounded-xl bg-brand-500/7 p-5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500/15 text-brand-text">
        <ArrowsClockwiseIcon className="size-4.5" weight="bold" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">
          {versionLabel(version)} is ready to install
        </div>
        {notice && (
          <div className="mt-1 text-[13px] leading-5 text-muted-foreground">
            {notice}
          </div>
        )}
        {release && (
          <div className="mt-1 text-[13px] leading-5 text-foreground/80">
            <Notes release={release} withFeatures={false} />
          </div>
        )}
      </div>
      <Button
        disabled={busy}
        onClick={() => {
          void restart();
        }}
        size="sm"
        variant="brand"
      >
        {busy
          ? status === "installing"
            ? "Installing…"
            : "Checking…"
          : "Restart to update"}
      </Button>
    </div>
  );
}

/**
 * Asks for a newer build, and says what it found where the button was: the
 * download it started shows as the page's ready update once it lands.
 */
function CheckForUpdates() {
  const check = useMutation(
    rpcClient.preferences.checkForUpdates.mutationOptions(),
  );
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const status = updateState?.type;
  if (check.isSuccess && status === "not-available") {
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <CheckCircleIcon className="size-4 text-brand-text" />
        You’re on the newest version
      </span>
    );
  }
  const working =
    check.isPending ||
    status === "checking" ||
    status === "available" ||
    status === "downloading";
  return (
    <Button
      disabled={working}
      onClick={() => {
        check.mutate({ inline: true });
      }}
      size="sm"
      variant="ghost-muted"
    >
      {status === "downloading" || status === "available"
        ? "Downloading…"
        : working
          ? "Checking…"
          : "Check for updates"}
    </Button>
  );
}

function LoadingEntries() {
  return Array.from({ length: 2 }).map((_, i) => (
    <div
      className="grid gap-6 pb-10 @xl/app-content:grid-cols-[9.5rem_1fr]"
      key={i}
    >
      <div className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-3 w-12" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="mt-4 h-20 w-full" />
      </div>
    </div>
  ));
}

function Unavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-foreground/3 px-6 py-14 text-center">
      <WifiSlashIcon className="size-6 text-muted-foreground/60" />
      <p className="text-sm text-muted-foreground">
        Couldn’t load the release notes. Check your connection and try again.
      </p>
      <Button onClick={onRetry} size="sm" variant="outline">
        Try again
      </Button>
    </div>
  );
}
