import { Favicon, FaviconFallback } from "@/client/components/favicon";
import {
  siteMarkUrl,
  useFaviconUrl,
  useScreenTheme,
} from "@/client/lib/favicon-url";
import { readsOnDark, useIconFit } from "@/client/lib/icon-fit";
import { cn } from "@/client/lib/utils";
import { useWhiteTileCutout } from "@/client/lib/white-tile-cutout";
import { useState } from "react";

/**
 * An app's icon: the site's own favicon through the proxy, so the directory,
 * the card, the band and the rail all draw a service the same way. A service
 * the directory ships a mark for is drawn with that mark in place of its
 * site's favicon, and an app with an icon of its own, or whose server drives
 * an app installed here, with that icon. Every one stands bare on whatever
 * holds it, inset a little inside its box at the larger sizes, softened at the
 * corners, and fitted to its ink (`useIconFit`), so a Mac app's squircle, a
 * full-bleed square and a site's glyph read the same size side by side. A
 * site with no icon anywhere has the initial every surface draws for it; with
 * no site to ask, the app's own initial on a quiet tile fills the box, so a
 * missing mark reads as missing everywhere.
 *
 * On a plate (`plate`), as wherever an app's icon is 40px or larger, every
 * icon fills one rounded square, so a glyph and an app's own tile read as
 * one set. What fills it goes by the icon's shape (`IconShape`): a glyph or
 * a circle sits on a plate in the screen's theme with a hairline edge, drawn
 * for that theme, white in light and a raised gray in dark, and on white in
 * dark too when its ink is too dark to read there. On a dark plate a site's
 * icon is its mark where the icon service could cut one out of its tile, so
 * a logo the site draws on white sits on the dark plate as well, and an
 * icon of its own drawn on a white tile is cut from it the same way in the
 * app (`useWhiteTileCutout`); a full-bleed square is the plate, rounded as iOS
 * rounds it, with the hairline over its edge; and a square with corners of
 * its own (a Mac app's squircle) fills the box unclipped, since rounding
 * those corners again leaves a sliver of them and its shadow cut off.
 */
export function AppIcon({
  className,
  icon,
  name,
  plate = false,
  site,
  size = "md",
}: {
  className?: string;
  /** The app's own icon, its installed Mac app's, or the directory's mark for the service, drawn in place of the site's. */
  icon?: string | undefined;
  /** What the app is called, which its initial comes from when it has no site. */
  name?: string | undefined;
  /** Draws the icon on a white plate. */
  plate?: boolean;
  site?: string | undefined;
  size?: "lg" | "md" | "sm" | "xl";
}) {
  // Corners rounded a little at every size, never a circle: most services'
  // icons are square, and a square inside a circle reads as a mistake. The
  // inset grows with the box, so the mark keeps the same share of it. No
  // ground of its own at any size: what it sits in is its surface.
  const box = {
    lg: "size-12 rounded-xl p-2",
    md: "size-9 rounded-lg p-1.5",
    // A favicon's own corners at this size: a tighter radius than the larger
    // boxes, so a small initial reads as a site's mark and not a pill.
    sm: "size-4 rounded-[3px]",
    xl: "size-16 rounded-2xl p-2.5",
  }[size];
  // On a plate the plate's corners are the icon's.
  const corners = plate
    ? undefined
    : size === "sm"
      ? "rounded-sm"
      : "rounded-[22%]";
  // A plate is in the screen's theme, and its icon is drawn for it.
  const screenTheme = useScreenTheme();
  const theme = plate ? screenTheme : undefined;
  const faviconUrl = useFaviconUrl(site ?? "", theme);
  // On a dark plate a site's mark comes first, cut out of its tile by the
  // icon service, and its icon once the service has none.
  const [markMissing, setMarkMissing] = useState<string>();
  const markUrl =
    !icon && site && theme === "dark" ? siteMarkUrl(site, "dark") : undefined;
  const mark = markUrl === markMissing ? undefined : markUrl;
  const fit = useIconFit(icon ?? mark ?? (site ? faviconUrl : undefined), {
    onPlate: plate,
    scheme: theme,
  });
  // On a dark plate an icon of its own that is a tile (App Store art) is
  // asked for its logo cut from the tile, which is white only some of the
  // time; the icon stays hidden until the answer is in.
  const isTile = fit.shape === "square" || fit.shape === "rounded";
  const cutout = useWhiteTileCutout(
    icon && theme === "dark" && isTile ? icon : undefined,
  );
  const cutoutFit = useIconFit(cutout ?? undefined, { onPlate: true });
  const awaitingCutout =
    icon && theme === "dark" && isTile && cutout === undefined;
  // Which plate the icon gets, once its shape is known; none before, while
  // the image is hidden.
  const plateKind = !plate
    ? undefined
    : !icon && !site
      ? "white"
      : awaitingCutout
        ? undefined
        : cutout
          ? cutoutFit.shape === undefined
            ? undefined
            : "dark"
          : mark !== undefined
            ? fit.shape === undefined
              ? undefined
              : "dark"
            : fit.shape === "square"
              ? "clip"
              : fit.shape === "rounded"
                ? "own"
                : fit.shape === undefined
                  ? undefined
                  : theme === "dark" && (!fit.ink || readsOnDark(fit.ink))
                    ? "dark"
                    : "white";
  const initial = name ? (
    <span
      aria-label={name}
      className={cn(
        "grid size-full place-items-center rounded-[inherit] font-semibold",
        plate
          ? "bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300"
          : "bg-foreground/10 text-foreground/60",
        size === "xl"
          ? "text-2xl"
          : size === "lg"
            ? "text-xl"
            : size === "sm"
              ? "text-[9px]"
              : "text-sm",
        // Line height pinned to the letter, so its box is never taller than a
        // small plate and the letter sits centered rather than low. After the
        // size, since a font size given later would take the line height back.
        "leading-none",
      )}
      role="img"
    >
      {initialOf(name)}
    </span>
  ) : null;
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden",
        // The initial is the plate's own art and fills it edge to edge.
        !icon && !site && "p-0",
        box,
        plate && "relative rounded-[22.37%] p-0",
        plateKind === "white" && "bg-white",
        plateKind === "dark" && "bg-gray-800",
        plateKind === "own" && "overflow-visible",
        className,
      )}
      style={
        plateKind === "white"
          ? PLATE_EDGE
          : plateKind === "dark"
            ? DARK_PLATE_EDGE
            : undefined
      }
    >
      {cutout ? (
        <img
          alt={name ?? ""}
          className={cn("size-full object-contain", cutoutFit.className)}
          crossOrigin={cutoutFit.crossOrigin}
          draggable={false}
          onLoad={cutoutFit.onLoad}
          src={cutout}
          style={cutoutFit.style}
        />
      ) : icon ? (
        <img
          alt={name ?? ""}
          className={cn(
            "size-full object-contain",
            corners,
            // An SVG mark carrying a half for each theme draws the plate's.
            theme === "light" && "scheme-light",
            theme === "dark" && "scheme-dark",
            fit.className,
            awaitingCutout && "opacity-0",
          )}
          crossOrigin={fit.crossOrigin}
          draggable={false}
          // The directory draws one per service, each a request the main
          // process answers, so the ones below the fold wait until the
          // scroll nears them rather than all arriving on open.
          loading="lazy"
          onLoad={fit.onLoad}
          src={icon}
          style={fit.style}
        />
      ) : mark !== undefined ? (
        <img
          alt={name ?? ""}
          className={cn("size-full object-contain", fit.className)}
          crossOrigin={fit.crossOrigin}
          draggable={false}
          loading="lazy"
          onError={() => {
            setMarkMissing(mark);
          }}
          onLoad={fit.onLoad}
          src={mark}
          style={fit.style}
        />
      ) : site ? (
        <Favicon
          // A mark that brought a square background of its own is softened
          // at the corners.
          className={cn("size-full border-0", corners, plate && "ring-0")}
          crossOrigin={fit.crossOrigin}
          fallback={
            <FaviconFallback
              className={cn("size-full", corners)}
              label={site}
            />
          }
          // An app goes by its name, never its site's host.
          hasTooltip={false}
          onLoad={fit.onLoad}
          style={fit.style}
          theme={theme}
          url={site}
        />
      ) : (
        initial
      )}
      {plateKind === "clip" ? (
        <span className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.14)] dark:shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.14)]" />
      ) : null}
    </span>
  );
}

/** A white plate's edge: a hairline and a soft shadow under it, as the plate sits on the page. */
const PLATE_EDGE = {
  boxShadow: "0 0 0 0.5px rgb(0 0 0 / 0.12), 0 1px 2px rgb(0 0 0 / 0.07)",
};

/** A dark plate's edge: a light hairline, as the plate is lighter than the page under it. */
const DARK_PLATE_EDGE = {
  boxShadow: "inset 0 0 0 0.5px rgb(255 255 255 / 0.1)",
};

function initialOf(label: string): string {
  const first = label.trim().codePointAt(0);
  return first === undefined ? "" : String.fromCodePoint(first).toUpperCase();
}
