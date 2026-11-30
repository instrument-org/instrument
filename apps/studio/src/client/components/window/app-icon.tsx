import { Favicon, FaviconFallback } from "@/client/components/favicon";
import { useFaviconUrl } from "@/client/lib/favicon-url";
import { useIconFit } from "@/client/lib/icon-fit";
import { cn } from "@/client/lib/utils";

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
 */
export function AppIcon({
  className,
  icon,
  name,
  site,
  size = "md",
}: {
  className?: string;
  /** The app's own icon, its installed Mac app's, or the directory's mark for the service, drawn in place of the site's. */
  icon?: string | undefined;
  /** What the app is called, which its initial comes from when it has no site. */
  name?: string | undefined;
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
  const corners = size === "sm" ? "rounded-sm" : "rounded-[22%]";
  const faviconUrl = useFaviconUrl(site ?? "");
  const fit = useIconFit(icon ?? (site ? faviconUrl : undefined));
  const initial = name ? (
    <span
      aria-label={name}
      className={cn(
        "grid size-full place-items-center rounded-[inherit] bg-foreground/10 font-semibold text-foreground/60",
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
        className,
      )}
    >
      {icon ? (
        <img
          alt={name ?? ""}
          className={cn("size-full object-contain", corners, fit.className)}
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
      ) : site ? (
        <Favicon
          // A mark that brought a square background of its own is softened
          // at the corners.
          className={cn("size-full border-0", corners)}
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
          url={site}
        />
      ) : (
        initial
      )}
    </span>
  );
}

function initialOf(label: string): string {
  const first = label.trim().codePointAt(0);
  return first === undefined ? "" : String.fromCodePoint(first).toUpperCase();
}
