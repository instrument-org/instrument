import { Favicon, FaviconFallback } from "@/client/components/favicon";
import { type LeadGround } from "@/client/components/lead-ground";
import {
  siteMarkUrl,
  useFaviconUrl,
  useScreenTheme,
} from "@/client/lib/favicon-url";
import { useIconLook } from "@/client/lib/icon-looks";
import { cn } from "@/client/lib/utils";
import {
  type IconInk,
  iconFit,
  iconShapeOf,
  plateFit,
  readsOnDark,
} from "@/shared/icon-fit";
import { type CSSProperties, type ReactNode, useState } from "react";

/**
 * The dot at the top right of an app's icon while its own sign-in needs the
 * person again and chats work on its site (`isUsableOnSite`). The icon's
 * parent is `relative`; `className` sets the ring to the ground it sits on,
 * and takes the shadow off where the icon has no plate under it.
 */
export function SignInBadge({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-warning-500 shadow-(--shadow-badge) ring-1 ring-background",
        className,
      )}
    />
  );
}

/**
 * An app's icon: the site's own favicon through the proxy, so the directory,
 * the card, the band and the rail all draw a service the same way. A service
 * the directory ships a mark for is drawn with that mark in place of its
 * site's favicon, and an app with an icon of its own, or whose server drives
 * an app installed here, with that icon. Every one stands bare on whatever
 * holds it, inset a little inside its box at the larger sizes, softened at the
 * corners, and fitted to its ink as the main process measured it
 * (`useIconLook`), so a Mac app's squircle, a
 * full-bleed square and a site's glyph read the same size side by side. A
 * site with no icon anywhere has the initial every surface draws for it; with
 * no site to ask, the app's own initial on a quiet tile fills the box, so a
 * missing mark reads as missing everywhere. Bare in a dark scheme, a glyph or
 * circle whose ink is too dark to read there stands on the white plate. Given
 * a `fallback`, an icon that is not in yet, does not load or was never there
 * is the fallback instead.
 *
 * On a plate (`plate`), as wherever an app's icon is 40px or larger, every
 * icon fills one rounded square, so a glyph and an app's own tile read as
 * one set. What fills it goes by the icon's shape (`IconShape`): a glyph or
 * a circle sits on a plate in the screen's theme with a hairline edge, drawn
 * for that theme, white in light and a raised gray in dark, and on white in
 * dark too when its ink is too dark to read there. On a dark plate a site's
 * icon is its mark where the icon service could cut one out of its tile, so
 * a logo the site draws on white sits on the dark plate as well, and an
 * icon of its own drawn on a white tile is cut from it the same way by the
 * main process (`whiteTileCutout`); a full-bleed square is the plate, rounded as iOS
 * rounds it, with the hairline over its edge; and a square with corners of
 * its own (a Mac app's squircle) fills the box unclipped, since rounding
 * those corners again leaves a sliver of them and its shadow cut off.
 *
 * On a toast or a dialog a plate is the ground's own soft tint in place of
 * white or gray. A mark that would sink into a dark dialog is drawn in one
 * color there, white, and one that would sink into dark glass gets the white
 * plate. An icon of its own that doesn't load gives way to the site's, or to
 * the initial.
 */
export function AppIcon({
  className,
  fallback,
  ground = "page",
  icon: ownIcon,
  name,
  plate = false,
  site,
  size = "md",
}: {
  className?: string;
  /** What to draw, in the icon's box, until its look is in and where it has no picture; an empty box and then an initial otherwise. */
  fallback?: ReactNode;
  /** What a plate sits on: the page, a dialog, or a toast, whose glass is the other theme's shade. */
  ground?: "page" | LeadGround;
  /** The app's own icon, its installed Mac app's, or the directory's mark for the service, drawn in place of the site's. */
  icon?: string | undefined;
  /** What the app is called, which its initial comes from when it has no site. */
  name?: string | undefined;
  /** Draws the icon on a white plate. */
  plate?: boolean;
  site?: string | undefined;
  size?: "lg" | "md" | "sm" | "xl";
}) {
  const [iconMissing, setIconMissing] = useState<string>();
  const icon = ownIcon === iconMissing ? undefined : ownIcon;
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
  // A plate is in the theme of what it sits on, and its icon is drawn for it.
  const pageTheme = useScreenTheme();
  const screenTheme =
    ground !== "toast" ? pageTheme : pageTheme === "dark" ? "light" : "dark";
  const theme = plate ? screenTheme : undefined;
  const faviconUrl = useFaviconUrl(site ?? "", theme);
  // On a dark plate a site's mark comes first, cut out of its tile by the
  // icon service, and its icon once the service has none.
  const [markMissing, setMarkMissing] = useState<string>();
  const markUrl =
    !icon && site && theme === "dark" ? siteMarkUrl(site, "dark") : undefined;
  const mark = markUrl === markMissing ? undefined : markUrl;
  const look = useIconLook(icon ?? mark ?? (site ? faviconUrl : undefined));
  // An SVG drawn in the dark scheme can carry another half for it.
  const ink =
    look === undefined
      ? undefined
      : screenTheme === "dark" && look.darkInk !== undefined
        ? look.darkInk
        : look.ink;
  const shape = ink ? iconShapeOf(ink) : ink;
  // On a dark plate an icon of its own that is a tile (App Store art) is
  // drawn as its logo cut from the tile, where the tile is white.
  const cutout =
    icon && theme === "dark" && (shape === "square" || shape === "rounded")
      ? look?.cutout
      : undefined;
  // Hidden until its look is in, so it never shows unfitted first.
  const hidden = look === undefined ? "opacity-0" : undefined;
  // Which plate the icon gets, once its look is in; none before, while the
  // image is hidden.
  const plateKind = !plate
    ? undefined
    : !icon && !site
      ? "initial"
      : shape === undefined
        ? undefined
        : cutout || mark !== undefined
          ? "dark"
          : shape === "square"
            ? "clip"
            : shape === "rounded"
              ? "own"
              : theme === "dark" && (!ink || readsOnDark(ink))
                ? "dark"
                : "white";
  // Bare in a dark scheme, a glyph or circle whose ink would sink into the
  // ground under it gets the white plate a plate draws it on.
  const backed =
    !plate &&
    screenTheme === "dark" &&
    (shape === "glyph" || shape === "round") &&
    ink !== null &&
    ink !== undefined &&
    !readsOnDark(ink);
  const onPlate = plate || backed;
  // Whether the mark, on the ground's own tint, would sink into a dark ground.
  const isSinking = plateKind === "white" && screenTheme === "dark";
  // What is under the icon where it is its ground's own tint rather than a plate.
  const tint =
    ground === "dialog"
      ? "bg-foreground/6"
      : ground === "toast" && !isSinking
        ? "bg-(--toast-plate)"
        : undefined;
  // A circle with something light in it reads by that, and would be a blank
  // disc in one color.
  const oneColor =
    ground === "dialog" && isSinking && (shape === "glyph" || ink?.light === 0)
      ? "brightness-0 invert"
      : undefined;
  const initial = name ? (
    <span
      aria-label={name}
      className={cn(
        "grid size-full place-items-center rounded-[inherit] font-semibold",
        plate && ground === "page"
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
        // An initial's tile is its plate: a white ground under it would show
        // at its antialiased corners.
        (plateKind === "white" || backed) && (tint ?? "bg-white"),
        plateKind === "dark" && (tint ?? "bg-gray-800"),
        plateKind === "own" && "overflow-visible",
        className,
      )}
      style={
        tint
          ? undefined
          : plateKind === "white" || plateKind === "initial" || backed
            ? PLATE_EDGE
            : plateKind === "dark"
              ? DARK_PLATE_EDGE
              : undefined
      }
    >
      {fallback !== undefined && look === undefined ? (
        fallback
      ) : cutout ? (
        <img
          alt={name ?? ""}
          className="size-full object-contain"
          draggable={false}
          src={cutout.url}
          style={fitStyle(cutout.ink, true)}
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
            oneColor,
            hidden,
          )}
          draggable={false}
          // The directory draws one per service, each a request the main
          // process answers, so the ones below the fold wait until the
          // scroll nears them rather than all arriving on open.
          loading="lazy"
          onError={() => {
            setIconMissing(icon);
          }}
          src={icon}
          style={fitStyle(ink, onPlate)}
        />
      ) : mark !== undefined ? (
        <img
          alt={name ?? ""}
          className={cn("size-full object-contain", hidden)}
          draggable={false}
          loading="lazy"
          onError={() => {
            setMarkMissing(mark);
          }}
          src={mark}
          style={fitStyle(ink, onPlate)}
        />
      ) : site ? (
        <Favicon
          // A mark that brought a square background of its own is softened
          // at the corners.
          className={cn(
            "size-full border-0",
            corners,
            plate && "ring-0",
            oneColor,
          )}
          fallback={
            fallback ?? (
              <FaviconFallback
                className={cn("size-full", corners)}
                label={site}
              />
            )
          }
          // An app goes by its name, never its site's host.
          hasTooltip={false}
          // The plate is chosen by the icon's own ink, white under a dark one.
          isOnPlate
          style={fitStyle(ink, onPlate)}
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

/**
 * Moves and scales an icon to its ink: `plateFit` where it sits on a plate,
 * `iconFit` where it stands bare. None for an icon whose ink is not known.
 */
function fitStyle(
  ink: IconInk | null | undefined,
  onPlate: boolean,
): CSSProperties | undefined {
  const fit = ink ? (onPlate ? plateFit(ink) : iconFit(ink)) : undefined;
  return fit
    ? {
        transform: `translate(${fit.x * 100}%, ${fit.y * 100}%) scale(${fit.scale})`,
      }
    : undefined;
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
