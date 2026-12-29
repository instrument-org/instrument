import { type AppListItem as App } from "@instrument-org/workspace/client";
import { Favicon } from "@/client/components/favicon";
import { projectColor } from "@/client/components/window/project-colors";
import { projectIcon } from "@/client/components/window/project-icons";
import { projectTint } from "@/client/components/window/project-tint";
import { cn } from "@/client/lib/utils";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useSyncExternalStore,
} from "react";

export type AccountLook = App["look"];

/** What tells an account from its service's others: the words it goes by and how it looks. */
export interface AccountFace {
  label: string;
  look: AccountLook;
}

/** Whether an account's mark is none on purpose. */
export function isPlain(look: AccountLook): boolean {
  return (
    look.isChosen &&
    look.emoji === undefined &&
    look.icon === undefined &&
    look.picture === undefined
  );
}

/** What an account goes by: the person's name for it, else its own. */
export function accountName(
  app: Pick<App, "account" | "look">,
): string | undefined {
  return app.look.name ?? app.account;
}

/** Whether each account's picture asked for this session is here, by address: false for one that couldn't be had. */
const pictures = new Map<string, boolean>();
const loading = new Set<string>();
const listeners = new Set<() => void>();

function subscribeToPictures(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function loadPicture(address: string) {
  if (loading.has(address) || pictures.get(address) === true) {
    return;
  }
  const settle = (isHere: boolean) => {
    loading.delete(address);
    pictures.set(address, isHere);
    for (const listener of listeners) {
      listener();
    }
  };
  const image = new Image();
  // jsdom can't decode ahead, so the picture is drawn as it is.
  if (typeof image.decode !== "function") {
    settle(true);
    return;
  }
  loading.add(address);
  image.src = address;
  image.decode().then(
    () => {
      settle(true);
    },
    () => {
      settle(false);
    },
  );
}

/** The account's picture once it is here, which one a service shows is fetched for; its other marks stand until then. */
function useHerePicture({ picture }: AccountLook): string | undefined {
  const isHere = useSyncExternalStore(
    subscribeToPictures,
    () => picture !== undefined && pictures.get(picture) === true,
  );
  useEffect(() => {
    if (picture !== undefined) {
      loadPicture(picture);
    }
  }, [picture]);
  return isHere ? picture : undefined;
}

/**
 * An account's mark by itself, `size` pixels across: its picture or its
 * company's icon in a square, its icon, emoji or else first letter in a
 * circle.
 */
export function AccountMark({
  className,
  face: { label, look },
  size,
}: {
  className?: string;
  face: AccountFace;
  size: number;
}) {
  const picture = useHerePicture(look);
  const icon = projectIcon(look.icon);
  const box = { height: size, width: size };
  if (picture !== undefined) {
    return (
      <img
        alt=""
        className={cn("block shrink-0 object-cover", className)}
        draggable={false}
        src={picture}
        style={{ ...box, borderRadius: squareCorner(size) }}
      />
    );
  }
  if (look.emoji !== undefined) {
    return (
      <span
        aria-hidden
        className={cn(
          "grid shrink-0 place-items-center rounded-full bg-white leading-none select-none dark:bg-gray-700",
          className,
        )}
        style={{ ...box, fontSize: Math.round(size * 0.68) }}
      >
        {look.emoji}
      </span>
    );
  }
  const letter = (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-(--project-tint-base) leading-none font-semibold text-white uppercase project-tint select-none",
        className,
      )}
      style={{
        ...box,
        ...projectTint(icon ? look.color : projectColor({ name: label })),
        fontSize: Math.round(size * 0.6),
      }}
    >
      {icon ? (
        <icon.Icon className="size-[68%]" weight="fill" />
      ) : (
        <span className="[text-box:trim-both_cap_alphabetic]">
          {firstLetter(label)}
        </span>
      )}
    </span>
  );
  return look.site === undefined ? (
    letter
  ) : (
    <Favicon
      className={cn("shrink-0 border-0 bg-white object-cover", className)}
      fallback={letter}
      hasTooltip={false}
      style={{ ...box, borderRadius: squareCorner(size) }}
      // Its white plate is white in dark too, where a site's dark icon is often white.
      theme="light"
      url={look.site}
    />
  );
}

/** By grapheme, so an accented letter or an emoji is one character. */
function firstLetter(label: string) {
  const [first] = new Intl.Segmenter().segment(label.trim());
  return first?.segment ?? "?";
}

function squareCorner(size: number) {
  return Math.max(3, Math.round(size * 0.24));
}

/** The clear edge between an app's icon and the mark on its corner. */
const EDGE = 1.5;

/**
 * An app's icon with its account's mark on the bottom-right corner, `reach`
 * pixels past it. The icon is cut away around the mark rather than the mark
 * ringed in a color, so it sits right on any ground and under any hover.
 * With no account to tell apart it is the icon alone.
 */
export function AccountIcon({
  children,
  face,
  reach = 5,
  size = 11,
}: {
  /** The app's icon. */
  children: ReactNode;
  face: AccountFace | undefined;
  reach?: number;
  /** The mark's own size, in pixels. */
  size?: number;
}) {
  return face === undefined ? (
    children
  ) : (
    <MarkedIcon face={face} reach={reach} size={size}>
      {children}
    </MarkedIcon>
  );
}

function MarkedIcon({
  children,
  face,
  reach,
  size,
}: {
  children: ReactNode;
  face: AccountFace;
  reach: number;
  size: number;
}) {
  // A picture and a site's icon are square, every other mark a circle.
  const isSquare =
    useHerePicture(face.look) !== undefined || face.look.site !== undefined;
  return (
    <span className="relative inline-grid shrink-0">
      <span className="grid" style={cutAround({ isSquare, reach, size })}>
        {children}
      </span>
      <span
        className="pointer-events-none absolute"
        data-account-mark={face.label}
        style={{ bottom: -reach, right: -reach }}
      >
        <AccountMark face={face} size={size} />
      </span>
    </span>
  );
}

function cutAround({
  isSquare: isSquareMark,
  reach,
  size,
}: {
  isSquare: boolean;
  reach: number;
  size: number;
}): CSSProperties {
  const hole = size + EDGE * 2;
  const corner = isSquareMark ? squareCorner(size) + EDGE : hole / 2;
  const shape = `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${hole} ${hole}"><rect width="${hole}" height="${hole}" rx="${corner}"/></svg>`,
  )}")`;
  const at = `${-(reach + EDGE)}px`;
  return {
    maskClip: "no-clip",
    maskComposite: "exclude",
    maskImage: `linear-gradient(#000, #000), ${shape}`,
    maskPosition: `0 0, right ${at} bottom ${at}`,
    maskRepeat: "repeat, no-repeat",
    maskSize: `auto, ${hole}px ${hole}px`,
  };
}
