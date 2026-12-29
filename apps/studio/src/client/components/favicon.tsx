import { FilePicture } from "@/client/components/window/file-picture";
import { useWatchedFileUrl } from "@/client/hooks/use-watched-file-url";
import { hostPathOfFileUrl } from "@/shared/file-url";
import {
  markIconlessThisSession,
  pageIconUrl,
  type SiteIconTheme,
  siteServedIconUrl,
  useFaviconUrl,
  useIsIconlessThisSession,
  useScreenTheme,
} from "@/client/lib/favicon-url";
import { useSharperIcon } from "@/client/lib/sharper-icon";
import { cn } from "@/client/lib/utils";
import { LegibleIcon } from "@/client/components/legible-icon";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { getDomain } from "tldts";
import { type CSSProperties, type ReactNode, useState } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { shownName, withoutWww } from "@instrument-org/shared";

/** The theme an SVG icon draws itself for, where it carries one of each. */
export const FAVICON_SCHEME_CLASS_NAME = "scheme-light dark:scheme-dark";

/**
 * A site's icon. Shown the moment it loads, with no fade: main answers nearly
 * every one from its copy on disk, and a fade would run on every icon in the
 * window at each launch.
 */
export function Favicon({
  className,
  fallback,
  hasTooltip = true,
  isOnPlate = false,
  style,
  theme,
  tooltip,
  url,
}: {
  className?: string;
  /** What to draw when the site has no icon anywhere; the site's initial on a quiet tile otherwise. */
  fallback?: ReactNode;
  /** Whether the icon names its site on hover; off where the row around it says more. */
  hasTooltip?: boolean;
  /** Whether the caller puts a plate the icon reads on under it, so it is drawn as it is. */
  isOnPlate?: boolean;
  /** Drawn on the icon itself, never on the stand-in for a site with none. */
  style?: CSSProperties | undefined;
  /** The theme to draw the icon for whatever the screen's, where what it sits on keeps one color in both. */
  theme?: SiteIconTheme;
  /** What the icon says on hover, where it stands for more than its own site; its host otherwise. */
  tooltip?: string;
  url: string;
}) {
  const hostname = URL.canParse(url) ? new URL(url).hostname : url;
  // A site with no icon gets its initial rather than a bitmap scaled up, and
  // one already found to have none this session draws it at once. Given an
  // icon later, it asks again.
  const isIconless = useIsIconlessThisSession(url);
  const faviconUrl = useFaviconUrl(url, theme);

  const icon = isIconless ? (
    (fallback ?? <FaviconFallback className={className} label={hostname} />)
  ) : (
    <LegibleIcon
      alt={`Favicon for ${hostname}`}
      className={cn(
        // A rounded rectangle, the way a browser tab softens a site's
        // own square mark, and what tells a site from an app's circle.
        // The hairline is a ring outside the box, so the icon has all of it.
        "size-4 shrink-0 rounded-sm ring-1 ring-border/50 dark:ring-0",
        theme === undefined
          ? FAVICON_SCHEME_CLASS_NAME
          : theme === "light"
            ? "scheme-light"
            : "scheme-dark",
        className,
      )}
      onError={() => {
        markIconlessThisSession(url);
      }}
      src={faviconUrl}
      style={style}
      theme={isOnPlate ? "light" : theme}
    />
  );
  if (!hasTooltip) {
    return icon;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{icon}</TooltipTrigger>
      <TooltipContent>{tooltip ?? hostname}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A site with no icon anywhere, as its initial on a quiet tile: the same
 * mark wherever the site is drawn, in the neutral of the chrome around it so
 * it reads as standing in for an icon rather than being one. The initial is
 * the host's, without its `www.`, so one site has one letter everywhere. An
 * address with no name (localhost, an IP address) has no initial worth
 * showing, so it gets a globe on the same tile.
 */
export function FaviconFallback({
  className,
  label,
}: {
  className?: string;
  /** The site's host or address, which the letter is read from. */
  label: string;
}) {
  const host = withoutWww(
    URL.canParse(label) ? new URL(label).hostname : label,
  );
  // The letter is the site's, as Safari draws it: `hioscar.com`'s H for
  // `accounts.hioscar.com`, not the subdomain's A.
  const first = (getDomain(host) ?? host).trim().codePointAt(0);
  const isNameless = isNamelessHost(host);
  // Drawn rather than laid out, so the letter scales with whatever box the
  // caller gives it, and a caller that sizes its icons by their svg sizes
  // this one too.
  return (
    <svg
      aria-label={`Favicon for ${host}`}
      className={cn("size-4 shrink-0", className)}
      role="img"
      viewBox="0 0 16 16"
    >
      <rect className="fill-foreground/10" height="16" rx="3" width="16" />
      {isNameless ? (
        <g className="stroke-foreground/60" fill="none" strokeWidth="1.1">
          <circle cx="8" cy="8" r="4.75" />
          <ellipse cx="8" cy="8" rx="2" ry="4.75" />
          <path d="M3.25 8h9.5" />
        </g>
      ) : (
        <text
          className="fill-foreground/60 font-semibold select-none"
          dominantBaseline="central"
          fontSize="9.5"
          textAnchor="middle"
          x="8"
          y="8.5"
        >
          {first === undefined ? "" : String.fromCodePoint(first).toUpperCase()}
        </text>
      )}
    </svg>
  );
}

/** A host that is only an address: empty, localhost, or an IPv4 or IPv6 address. */
function isNamelessHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  return (
    name === "" ||
    name === "localhost" ||
    name.endsWith(".localhost") ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(name) ||
    name.startsWith("[")
  );
}

/**
 * A page's mark: the icon the page announced for itself, as Chromium's tab
 * strip draws it (embedded bytes as they are, a web address fetched by main
 * for the page), else its site's icon from the app's store, else the site's
 * initial. The one way every surface draws a site: tabs, rows, chips,
 * menus. A page of a file on the computer has the icon it names on the
 * computer, else its file's own mark (`FilePicture`). A page with no web address (a fresh tab)
 * has the globe.
 */
export function PageFavicon({
  className,
  favicon,
  hasTooltip = true,
  url,
}: {
  className?: string;
  /** The icon the page last announced, when one is known. */
  favicon?: string | undefined;
  /** Whether the icon names its site on hover; off where the row around it says more. */
  hasTooltip?: boolean;
  url: string | undefined;
}) {
  // An announced icon that does not load gives way to the site's.
  const [failed, setFailed] = useState<string | undefined>();
  if (favicon && failed !== favicon && /^(?:data|blob):/i.test(favicon)) {
    return (
      <LegibleIcon
        alt=""
        className={cn("size-4 shrink-0 rounded-sm", className)}
        draggable={false}
        onError={() => {
          setFailed(favicon);
        }}
        src={favicon}
      />
    );
  }
  // An icon the page named on the web, fetched by main for the page; the
  // site's icon where it can't be had.
  const namedSrc =
    favicon && url && /^https?:/i.test(favicon) && /^https?:/i.test(url)
      ? pageIconUrl(favicon, url)
      : undefined;
  if (namedSrc && failed !== namedSrc) {
    return (
      <LegibleIcon
        alt=""
        className={cn("size-4 shrink-0 rounded-sm", className)}
        draggable={false}
        onError={() => {
          setFailed(namedSrc);
        }}
        src={namedSrc}
      />
    );
  }
  if (url && /^https?:/i.test(url)) {
    return <Favicon className={className} hasTooltip={hasTooltip} url={url} />;
  }
  const filePath = hostPathOfFileUrl(url);
  if (filePath !== undefined) {
    return (
      <LocalPageIcon
        className={className}
        filePath={filePath}
        iconPath={hostPathOfFileUrl(favicon)}
      />
    );
  }
  return (
    <GlobeIcon
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    />
  );
}

/**
 * The icon a page on this computer names, a file beside it which the renderer
 * reads through the computer's file channel rather than at its address, at
 * each version of it; the page's own picture where it names none that loads.
 */
function LocalPageIcon({
  className,
  filePath,
  iconPath,
}: {
  className?: string;
  filePath: string;
  iconPath: string | undefined;
}) {
  const src = useWatchedFileUrl(iconPath);
  const [failed, setFailed] = useState<string>();
  return src && failed !== src ? (
    <LegibleIcon
      alt=""
      className={cn("size-4 shrink-0 rounded-sm", className)}
      draggable={false}
      onError={() => {
        setFailed(src);
      }}
      src={src}
    />
  ) : (
    <FilePicture
      className={cn("size-4 shrink-0", className)}
      hostPath={filePath}
      name={shownName(filePath)}
    />
  );
}

/**
 * A page's mark drawn larger than a tab draws it, as a start page tile does:
 * `PageFavicon`, or, where what it draws is smaller than the tile's pixels,
 * a larger copy of the same picture from the site's icons (`useSharperIcon`).
 */
export function LargePageFavicon({
  className,
  favicon,
  size,
  url,
}: {
  className?: string;
  /** The icon the page last announced, when one is known. */
  favicon?: string | undefined;
  /** The side the icon is drawn at, in CSS pixels. */
  size: number;
  url: string;
}) {
  const theme = useScreenTheme();
  const siteIcon = useFaviconUrl(url);
  const isWeb = /^https?:/i.test(url);
  // What `PageFavicon` draws for a web page, in its order.
  const drawn = !isWeb
    ? undefined
    : favicon && /^(?:data|blob):/i.test(favicon)
      ? favicon
      : favicon && /^https?:/i.test(favicon)
        ? pageIconUrl(favicon, url)
        : siteIcon;
  const sharper = useSharperIcon(
    drawn,
    isWeb ? [siteIcon, siteServedIconUrl(url, theme)] : [],
    Math.ceil(size * window.devicePixelRatio),
  );
  if (sharper === undefined || sharper === drawn) {
    return (
      <PageFavicon
        className={className}
        favicon={favicon}
        hasTooltip={false}
        url={url}
      />
    );
  }
  return (
    <LegibleIcon
      alt=""
      className={cn("size-4 shrink-0 rounded-sm", className)}
      draggable={false}
      src={sharper}
    />
  );
}
