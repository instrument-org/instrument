import { LegibleIcon } from "@/client/components/legible-icon";
import { type WindowTab } from "@/shared/window/window-tab";
import { GenericAppIcon } from "@/client/components/icons/generic-app-icon";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
import { type OpenTarget } from "@/shared/open-target";
import {
  keepMiddleButtonFromScrolling,
  useGesturesFor,
} from "@/client/hooks/use-open-target";
import {
  markIconlessThisSession,
  useFaviconUrl,
  useIsIconlessThisSession,
} from "@/client/lib/favicon-url";
import {
  destinationParts,
  mailtoAddress,
  webUrl,
} from "@/client/lib/link-target";
import { type TidyLink, tidyLink, titleLabel } from "@/client/lib/tidy-link";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import {
  settingsPathOf,
  settingsTargetOf,
} from "@/client/components/settings/settings-index";
import { SETTINGS_TAB_ICONS } from "@/client/components/settings/settings-tab-icons";
import { ScreenMark } from "@/client/components/window/app-chip";
import { isScreenName } from "@/shared/instrument-screens";
import { settingsLinkPlatform } from "@/shared/settings-links";
import { isMapsLink, isOtherAppLink } from "@/shared/app-links";
import { osConventionsFor } from "@/shared/os-conventions";
import { type InstrumentLink, instrumentLinkOf } from "@instrument-org/shared";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react/EnvelopeSimple";
import { FadersHorizontalIcon } from "@phosphor-icons/react/FadersHorizontal";
import { FingerprintIcon } from "@phosphor-icons/react/Fingerprint";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { atom, useAtomValue } from "jotai";
import {
  Children,
  isValidElement,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";

import { EmailLink } from "./email-link";
import { ExternalLink } from "./external-link";
import { FAVICON_SCHEME_CLASS_NAME, PageFavicon } from "./favicon";
import { OpenAppLinkDialog } from "./open-app-link-dialog";
import { OutsideHintTooltip } from "./outside-hint";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { LinkedTabsContext } from "./transcript/linked-tabs-context";
import { AccountIcon } from "./window/account-mark";
import { AppIcon } from "./window/app-icon";
import { appTabsAtom } from "./window/app-tabs";
import { ChatGlyph } from "./window/chat-glyph";
import { ProjectMark } from "./window/project-mark";
import { useProjectsById } from "./window/projects-by-id";
import { namesService, useAppsBySlug } from "./window/apps-by-slug";
import { contentOfAddress, useContentDrag } from "./window/drag/content-drag";
import { closedTabsOf } from "@/shared/window/closed-entry";
import { tabNamed } from "@/shared/window/tab-model";
import { chatOfHref } from "@/shared/window/window-href";
import { windowTabsAtom } from "./window/window-tabs";
import { InstrumentGlyph } from "./wordmark";
import { UNBROKEN_LABEL_MAX } from "./reply-blocks/rehype-unbroken-inline";

/**
 * Selects with the words around a link or chip that drags. Chromium's own
 * styles take `draggable="true"` out of selection, so a sentence selected
 * across one would show and copy a gap where it is. `auto` takes the
 * surrounding text's selection rather than turning it on everywhere.
 */
const DRAGGABLE_SELECTS = "select-auto";

/**
 * A chip drawn inside a sentence: a small icon, then a short label naming what
 * it points at.
 *
 * For the two things a link can open that are not a page: a file, and a
 * message. A link to a page is text in the sentence it was written into,
 * because a box around one says only that it is a link, which the underline
 * and the site's own icon already said.
 *
 * Inline like the words around it. A short label keeps to one line, so the
 * chip moves to the next line whole ({@link ChipBody}); a long one breaks
 * across lines the way the sentence does, each piece in its own frame,
 * rather than jumping to the next line and leaving a ragged gap behind. That
 * is also why a clickable chip is a span acting as a button
 * ({@link ChipButton}) rather than a button: a button is always one box and
 * never breaks.
 *
 * Its border is drawn around the text without adding to the line, which is
 * what keeps a paragraph that mentions a file as tight as the one under it.
 * It has no padding above or below: the box is as tall as the font's own
 * ascent and descent plus the border, 20px on a reply's 22.5px line, so chips
 * on neighboring lines stand apart. Any padding there makes them touch, and
 * a table cell, whose line is exactly twenty pixels, is where that binds
 * hardest. The right side is a little wider than the left,
 * where the label ends rather than an icon, and no wider, so a comma or a
 * closing parenthesis after the chip sits against it.
 *
 * No font size of its own: the label is the size of the sentence it sits in,
 * which the surface around it set (a reply's 14px, a card's 12px). See the
 * sizing note on `Markdown`.
 */
export const INLINE_CHIP_CLASS_NAME = [
  DRAGGABLE_SELECTS,
  "inline rounded-md border border-border bg-muted/50 pr-1 pl-[3px] box-decoration-clone leading-4 font-medium text-foreground no-underline! hover:bg-muted",
  // On a sent message's tinted bubble a gray fill muddies the tint, so the
  // chip lifts off it in white instead.
  "in-data-[slot=user-message-content]:border-black/8 in-data-[slot=user-message-content]:bg-white/60 in-data-[slot=user-message-content]:hover:bg-white/80 dark:in-data-[slot=user-message-content]:border-white/10 dark:in-data-[slot=user-message-content]:bg-white/10 dark:in-data-[slot=user-message-content]:hover:bg-white/15",
].join(" ");

/**
 * The box a chip's icon sits in, ahead of its label. Joined to the label's
 * first word by {@link ChipBody}, so a line never ends on a chip's icon alone.
 * Out of prose, whose margin of over an em on every image would push an
 * app's mark out of the slot and leave the chip blank in a reply.
 * Layout containment keeps the slot's baseline at its bottom edge whatever it
 * holds, so a mark drawn as a letter (an app's initial) sits where an image
 * does rather than on the letter's own baseline.
 */
export const INLINE_CHIP_ICON_SLOT_CLASS_NAME =
  "not-prose mr-1 inline-flex h-3 min-w-3 items-center justify-center align-[-1px] [contain:layout]";

/** The icon that leads a chip, sized to what the chip's height leaves it. */
export const INLINE_CHIP_ICON_CLASS_NAME =
  "size-3 shrink-0 text-muted-foreground";

/**
 * A link that stays in the sentence it was written into.
 *
 * The same weight as that sentence, so the underline is the only thing setting
 * it apart, and bold where the writer bolded it. The typography styles set a
 * heavier one, which made a paragraph carrying several links read as a
 * paragraph with several emphasized phrases in it, none of which the writer had
 * emphasized.
 *
 * Both of these are spelled out, the weight as `inherit`, because only half the
 * places one of these is drawn is prose: a reply takes its link styling from
 * the typography styles and a sent message takes none at all. Both are
 * important because those styles and a utility class carry the same
 * specificity, and the typography ones are declared later.
 *
 * The anchor draws no rule of its own, which is the other half of what
 * `no-underline` is for: the label inside it draws its own, and one declared
 * out here would run under the icon as well.
 */
const INLINE_LINK_CLASS_NAME = `[font-weight:inherit]! no-underline! ${DRAGGABLE_SELECTS}`;

/**
 * The underline, on the label rather than on the anchor around it, which
 * leaves the icon in front unruled where an anchor-wide decoration would have
 * struck through it. Set a little below the text and lighter than it, so it
 * reads as a link without crowding the descenders; full strength on hover.
 */
const INLINE_LINK_UNDERLINE_CLASS_NAME =
  "underline decoration-foreground/40 underline-offset-3 [a:hover_&]:decoration-foreground";

/**
 * A chip's insides: its icon, then its label. A short label keeps to one
 * line with its icon; a longer one wraps, with the icon held to its first
 * word when the label is text, so a line never ends on an icon alone. Either
 * way it sets its own wrapping rather than taking it from around the chip.
 *
 * A chip that opens something outside the app (another app, the system's
 * settings, a mail app) ends on an arrow, the mark software uses for a link
 * that goes elsewhere: an app's own chip wears that app's icon whether it
 * opens the app's page here or the app itself.
 */
export function ChipBody({
  children,
  icon,
  leavesApp = false,
}: {
  children: ReactNode;
  icon: ReactNode;
  leavesApp?: boolean;
}) {
  const arrow = leavesApp && (
    // Out of the line, in room kept for it, since a line can break between a
    // picture in it and the bracket or comma after the chip.
    <span className="relative pl-3">
      <ArrowUpRightIcon
        aria-hidden
        className="absolute top-1/2 right-0 size-2.5 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
  const slot = <span className={INLINE_CHIP_ICON_SLOT_CLASS_NAME}>{icon}</span>;
  if (labelLength(children) <= UNBROKEN_LABEL_MAX) {
    return (
      <span className="whitespace-nowrap">
        {slot}
        {children}
        {arrow}
      </span>
    );
  }
  const [first, rest] = splitFirstWord(children);
  if (first === undefined) {
    return (
      <span className="whitespace-normal">
        {slot}
        {children}
        {arrow}
      </span>
    );
  }
  return (
    <span className="wrap-anywhere whitespace-normal">
      <span className="whitespace-nowrap">
        {slot}
        {first}
      </span>
      {arrow ? <EndingWith mark={arrow}>{rest}</EndingWith> : rest}
    </span>
  );
}

/** A label's words with a mark after them, held to the last word where that is text. */
function EndingWith({
  children,
  mark,
}: {
  children: ReactNode;
  mark: ReactNode;
}) {
  const pieces = Children.toArray(children);
  const end = pieces.at(-1);
  const last = typeof end === "string" ? (/\S+$/.exec(end)?.[0] ?? "") : "";
  const held =
    last.length <= HELD_WORD_MAX ? last : (/.$/u.exec(last)?.[0] ?? "");
  return (
    <>
      {typeof end === "string"
        ? [...pieces.slice(0, -1), end.slice(0, end.length - held.length)]
        : pieces}
      <span className="whitespace-nowrap">
        {held}
        {mark}
      </span>
    </>
  );
}

/** How many characters of text a label shows, through any markup in it. */
function labelLength(children: ReactNode): number {
  return Children.toArray(children).reduce<number>(
    (length, child) =>
      length +
      (typeof child === "string" || typeof child === "number"
        ? String(child).length
        : isValidElement<{ children?: ReactNode }>(child)
          ? labelLength(child.props.children)
          : 0),
    0,
  );
}

/** The longest word a label keeps whole beside its icon or its arrow. */
const HELD_WORD_MAX = 16;

/**
 * A label's first word and what follows it, for a label that starts with
 * text (a string, or a list of children whose first is one, the way Markdown
 * hands a link's label over). Nothing to split for any other label. A long
 * first word, such as a file's name, gives only its first letter, so the rest
 * can break where the line runs out rather than run out of the reply.
 */
function splitFirstWord(
  children: ReactNode,
): [string, ReactNode] | [undefined, undefined] {
  // Keyed by React, so the pieces after the first word render as a list
  // without asking each for a key.
  const [head, ...tail] = Children.toArray(children);
  if (typeof head !== "string") {
    return [undefined, undefined];
  }
  const [word = ""] = /^\S*/.exec(head) ?? [];
  const held =
    word.length <= HELD_WORD_MAX ? word : (/^./u.exec(word) ?? [""])[0];
  return [held, [head.slice(held.length), ...tail]];
}

/**
 * A chip that opens what it names, from a click or from Enter or Space while
 * focused, the way a button would, and with a button's arrow rather than the
 * text cursor the span would take from the prose around it.
 */
export function ChipButton({
  className,
  onActivate,
  tabIndex = 0,
  ...props
}: Omit<React.ComponentProps<"span">, "onClick" | "onKeyDown" | "role"> & {
  onActivate: (event: {
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }) => void;
}) {
  return (
    <span
      {...props}
      className={cn(INLINE_CHIP_CLASS_NAME, "cursor-default", className)}
      onClick={onActivate}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onActivate(event);
        }
      }}
      role="button"
      tabIndex={tabIndex}
    />
  );
}

/**
 * One link, drawn as whatever its destination makes it.
 *
 * The single place that decides, so a link reads the same in a reply and in the
 * message that prompted it. The decision is made from `href` alone, and
 * `children` is the label, markup included -- a host in backticks, a bolded
 * title.
 */
export function InlineLink({
  children,
  className,
  href,
  ...props
}: Omit<React.ComponentProps<"a">, "children"> & {
  children: ReactNode;
  href: string;
}) {
  const address = mailtoAddress(href);
  if (address) {
    return (
      <MailLink address={address} className={className}>
        {children}
      </MailLink>
    );
  }

  const link = instrumentLinkOf(href);
  if (link?.kind === "tab") {
    return (
      <TabLink address={href} className={className} link={link}>
        {children}
      </TabLink>
    );
  }
  if (link) {
    return (
      <AppLink address={href} className={className} link={link}>
        {children}
      </AppLink>
    );
  }

  const settingsPlatform = settingsLinkPlatform(href);
  if (settingsPlatform) {
    return (
      <SystemSettingsLink
        className={className}
        href={href}
        platform={settingsPlatform}
      >
        {children}
      </SystemSettingsLink>
    );
  }

  if (isOtherAppLink(href) || (isMacOS() && isMapsLink(href))) {
    return (
      <OtherAppLink className={className} href={href}>
        {children}
      </OtherAppLink>
    );
  }

  return (
    <WebLink {...props} className={className} href={href}>
      {children}
    </WebLink>
  );
}

/**
 * A link that opens another app by its own address (`slack://open`), as a
 * chip wearing that app's icon, with its name in the tooltip: it opens an app
 * rather than a page. The app is the one this computer hands the link to;
 * where none does (an app not installed, a reply read on another computer)
 * the label is plain text, as a link to nothing. A click asks before opening
 * unless the person chose to always open the link's scheme, which the main
 * process decides.
 *
 * A Maps link is a web address as well, so it has a web link's menu, which
 * opens Maps' website, and stays a web link where Maps is missing.
 */
function OtherAppLink({
  children,
  className,
  href,
}: {
  children: ReactNode;
  className?: string;
  href: string;
}) {
  const appQuery = rpcClient.utils.appForLink.queryOptions({
    input: { url: href },
    staleTime: Infinity,
  });
  const { data: target, isPending } = useQuery(appQuery);
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const gesturesFor = useGesturesFor();
  const isMaps = isMapsLink(href);
  const label = textOf(children);
  const tidy = label === undefined ? undefined : tidyLink(href, label);
  if (!isPending && !target) {
    if (isMaps) {
      return (
        <WebLink className={className} href={href}>
          {children}
        </WebLink>
      );
    }
    return <span className={className}>{children}</span>;
  }
  const open = async (answer?: "always" | "once") => {
    try {
      // A click while the lookup is out waits for it, since the question
      // names the app.
      const app = await queryClient.fetchQuery(appQuery);
      if (!app) {
        return;
      }
      const { opened } = await rpcClient.utils.openAppLink.call({
        answer,
        url: href,
      });
      if (!opened) {
        setAsking(true);
      }
    } catch (error) {
      toast.error("Couldn’t open that link", { cause: error });
    }
  };
  const chip = (
    <ChipButton
      className={className}
      data-href={href}
      onActivate={() => {
        void open();
      }}
      // Another app has one place to open in, so the middle button opens
      // it there as any click does.
      onAuxClick={(event) => {
        if (event.button === 1) {
          event.preventDefault();
          void open();
        }
      }}
      onContextMenu={
        isMaps
          ? gesturesFor(
              { kind: "page", url: href },
              { addReferral: false, isLink: true },
            ).onContextMenu
          : undefined
      }
      onMouseDown={keepMiddleButtonFromScrolling}
    >
      <ChipBody
        icon={
          target?.iconUrl ? (
            <img alt="" className="size-3 rounded-xs" src={target.iconUrl} />
          ) : (
            <GenericAppIcon className={INLINE_CHIP_ICON_CLASS_NAME} />
          )
        }
        leavesApp
      >
        {tidy ? <TidyLabel tidy={tidy} /> : children}
      </ChipBody>
    </ChipButton>
  );
  const question = (
    <OpenAppLinkDialog
      address={href}
      appName={target?.name ?? ""}
      iconUrl={target?.iconUrl ?? undefined}
      onOpen={(always) => {
        void open(always ? "always" : "once");
      }}
      onOpenChange={(next) => {
        if (!next) {
          setAsking(false);
        }
      }}
      open={asking}
    />
  );
  if (!target) {
    return (
      <>
        {chip}
        {question}
      </>
    );
  }
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>{chip}</TooltipTrigger>
        <TooltipContent>{target.name}</TooltipContent>
      </Tooltip>
      {question}
    </>
  );
}

/**
 * A link that opens a page of the system's own settings, as a chip: what it
 * opens is an app on the computer rather than a page, which a gear in front
 * says, and the tooltip names the app by the system the link was written
 * for, so a reply written on Windows reads the same on a Mac.
 */
function SystemSettingsLink({
  children,
  className,
  href,
  platform,
}: {
  children: ReactNode;
  className?: string;
  href: string;
  platform: string;
}) {
  const gestures = useGesturesFor()(
    { kind: "page", url: href },
    { addReferral: false, isLink: true },
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ChipButton
          className={className}
          data-href={href}
          onActivate={gestures.opening(() => gestures.primary?.run()).onClick}
          onAuxClick={gestures.onAuxClick}
          onContextMenu={gestures.onContextMenu}
        >
          <ChipBody
            icon={<GearSixIcon className={INLINE_CHIP_ICON_CLASS_NAME} />}
            leavesApp
          >
            {children}
          </ChipBody>
        </ChipButton>
      </TooltipTrigger>
      <TooltipContent>
        {osConventionsFor(platform).systemSettings}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * An app's own icon at the chip's size, looked up by slug the way the tab
 * strip looks one up; a slug the window has no app for gets the generic mark.
 * An account's mark sits within the chip's edge, beside an icon a little
 * smaller, unless the chip's `label` says only the service's name.
 */
export function AppChipIcon({ label, slug }: { label?: string; slug: string }) {
  const app = useAppsBySlug().get(slug);
  if (!app) {
    return <GenericAppIcon className={INLINE_CHIP_ICON_CLASS_NAME} />;
  }
  const face =
    label !== undefined && namesService(label, slug, app)
      ? undefined
      : app.face;
  const icon = (
    <AppIcon
      className={face ? "size-[11px]! rounded-xs" : "size-3! rounded-xs"}
      name={app.name}
      icon={app.icon}
      site={app.site}
      size="sm"
    />
  );
  return face === undefined ? (
    icon
  ) : (
    // Up by the mark's reach, so the two together sit in the line's middle.
    <span className="inline-flex -translate-y-px pr-[4px]">
      <AccountIcon face={face} reach={4} size={9}>
        {icon}
      </AccountIcon>
    </span>
  );
}

/**
 * A project's own mark at the chip's size, looked up by id; an id the
 * workspace has no project for (one since removed) gets the folder.
 */
export function ProjectChipIcon({ id }: { id: string }) {
  const project = useProjectsById().get(id);
  if (!project) {
    return <FolderSimpleIcon className={INLINE_CHIP_ICON_CLASS_NAME} />;
  }
  return (
    <ProjectMark
      className="size-3! rounded-[3px] text-[8px]"
      project={project}
    />
  );
}

/**
 * A link to something inside the app, as a chip naming what kind of thing.
 *
 * A chip for the same reason a file is one: what it opens is not a page, and
 * the glyph in front says which of the app's own things it is, a task or a
 * memory or a chat, the way a site's icon says which site. Drawn from the
 * address alone, with nothing asked of the server, so it renders as the reply
 * streams; a memory since forgotten or a chat since gone is still a chip,
 * and what it opens says so.
 *
 * The gestures are the ones every openable thing answers, so a middle click
 * gives it a tab of its own and a right click offers the list. A surface with
 * nowhere to open one -- a transcript outside the window the thing lives in
 * -- draws the chip and nothing happens on it, which reads as a mention
 * rather than a broken link.
 */
function AppLink({
  address,
  children,
  className,
  link,
  shows,
}: {
  /** The address the link was written as, which a drag of the chip holds. */
  address: string;
  children: ReactNode;
  className?: string;
  link: InstrumentLink;
  /**
   * What a linked tab shows, which every gesture but a plain click opens
   * where it asks, since a place of its own is one only a copy can have.
   */
  shows?: OpenTarget;
}) {
  const gesturesFor = useGesturesFor();
  const gestures = gesturesFor(
    { href: link.href, kind: "screen" },
    { isLink: true },
  );
  const placed = shows ? gesturesFor(shows, { isLink: true }) : gestures;
  const dragProps = useContentDrag(
    contentOfAddress(address, textOf(children) ?? ""),
  );
  const open = gestures.destinations.find((entry) => entry.id === "open");
  const body = (
    <ChipBody icon={<AppLinkIcon label={textOf(children)} link={link} />}>
      {children}
    </ChipBody>
  );

  if (!open) {
    return (
      <span
        className={cn(INLINE_CHIP_CLASS_NAME, "hover:bg-muted/50", className)}
      >
        {body}
      </span>
    );
  }
  const chip = (
    <ChipButton
      {...dragProps}
      className={className}
      onActivate={placed.opening(open.run).onClick}
      onAuxClick={placed.onAuxClick}
      onContextMenu={placed.onContextMenu}
    >
      {body}
    </ChipButton>
  );
  // A setting's chip says where in Settings it goes, since its label is the
  // setting's name and could as well be a memory's or a chat's.
  if (link.kind !== "settings") {
    return chip;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent>{settingsPathOf(link.name)}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The icon for a kind of thing, the same one the app shows for it elsewhere,
 * and for an app, the app's own icon.
 */
export function AppLinkIcon({
  label,
  link,
}: {
  /** The words the link is on. */
  label?: string | undefined;
  link: InstrumentLink;
}) {
  switch (link.kind) {
    case "app": {
      return (
        <AppChipIcon {...(label !== undefined && { label })} slug={link.name} />
      );
    }
    case "chat": {
      return (
        <ChatGlyph
          chat={chatOfHref(link.href)}
          className={INLINE_CHIP_ICON_CLASS_NAME}
        />
      );
    }
    case "memory": {
      return <FingerprintIcon className={INLINE_CHIP_ICON_CLASS_NAME} />;
    }
    case "project": {
      return <ProjectChipIcon id={link.name} />;
    }
    case "screen": {
      return isScreenName(link.name) ? (
        <ScreenMark className={INLINE_CHIP_ICON_CLASS_NAME} name={link.name} />
      ) : (
        <AppWindowIcon className={INLINE_CHIP_ICON_CLASS_NAME} />
      );
    }
    // A setting shows the icon of its page in the Settings sidebar.
    case "settings": {
      const target = settingsTargetOf(link.name);
      const Mark =
        target.kind === "search"
          ? FadersHorizontalIcon
          : SETTINGS_TAB_ICONS[target.tab];
      return <Mark className={INLINE_CHIP_ICON_CLASS_NAME} />;
    }
    case "skill": {
      return <CubeIcon className={INLINE_CHIP_ICON_CLASS_NAME} />;
    }
    case "group": {
      return <TabGroupIcon className={INLINE_CHIP_ICON_CLASS_NAME} />;
    }
    // A tab is a place in the window.
    case "tab": {
      return <AppWindowIcon className={INLINE_CHIP_ICON_CLASS_NAME} />;
    }
    // A task wears the app's own mark, the way the tab's location row draws
    // one: a task is the app at work rather than a thing it holds.
    case "task": {
      return <InstrumentGlyph className="size-3 shrink-0 text-brand-600" />;
    }
  }
}

/**
 * A link to a tab: drawn as a link to the web page it is on, wherever that is
 * known from, and a chip for any other tab.
 *
 * A tab open in some window, or that this one closed and can reopen, is gone
 * to by its id. Past that, on another computer included, the link is one to
 * the page its tab was on when the reply was written
 * ({@link LinkedTabsContext}).
 */
function TabLink(props: {
  address: string;
  children: ReactNode;
  className?: string;
  link: InstrumentLink;
}) {
  const { address, children, className, link } = props;
  const saved = useContext(LinkedTabsContext)?.get(link.name);
  const here = useAtomValue(useMemo(() => tabHereAtom(link.name), [link.name]));
  const gesturesFor = useGesturesFor();
  const gestures = gesturesFor(
    { href: link.href, kind: "screen" },
    { isLink: true },
  );
  const dragProps = useContentDrag(
    contentOfAddress(address, textOf(children) ?? ""),
  );
  if (here === undefined && saved) {
    return (
      <WebLink className={className} href={saved.url} title={saved.title}>
        {children}
      </WebLink>
    );
  }
  const page =
    here === undefined
      ? undefined
      : here.kind === "page" && here.url !== undefined
        ? { title: here.title, url: here.url }
        : saved;
  const url = page && webUrl(page.url);
  const open = gestures.destinations.find((entry) => entry.id === "open");
  if (!page || !url || !open) {
    const shows = here && shownBy(here);
    return <AppLink {...props} {...(shows ? { shows } : {})} />;
  }
  // A plain click brings up the tab where it is. Every other gesture asks
  // for a place of its own, which only the page it shows can have, so those
  // and the menu are a link to that page's.
  const pageGestures = gesturesFor(
    { kind: "page", url: page.url },
    { isLink: true },
  );
  const clicks = pageGestures.opening(open.run);
  return (
    <OutsideHintTooltip
      app={pageGestures.outsideApp}
      content={
        <>
          {page.title && <p className="mb-1">{page.title}</p>}
          <LinkDestination url={url} />
        </>
      }
      maxWidth="24rem"
    >
      <span
        {...dragProps}
        className={cn(
          INLINE_LINK_CLASS_NAME,
          // Prose colors only an anchor as a link, and only an
          // `ExternalLink` gets the pointer.
          "cursor-pointer! text-(--tw-prose-links)",
          className,
        )}
        onAuxClick={pageGestures.onAuxClick}
        onClick={clicks.onClick}
        onContextMenu={pageGestures.onContextMenu}
        onMouseDown={clicks.onMouseDown}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            open.run();
          }
        }}
        role="link"
        tabIndex={0}
      >
        <span className="whitespace-nowrap">
          <PageFavicon
            className="my-0! mr-1 inline-block size-3.5 align-middle"
            favicon={here?.kind === "page" ? here.favicon : undefined}
            hasTooltip={false}
            url={page.url}
          />
          <bdi
            className={cn(
              "whitespace-normal",
              INLINE_LINK_UNDERLINE_CLASS_NAME,
            )}
          >
            {children}
          </bdi>
        </span>
      </span>
    </OutsideHintTooltip>
  );
}

/** What a tab shows, as a link to it would open it anywhere else. */
function shownBy(tab: WindowTab): OpenTarget | undefined {
  if (tab.kind === "screen") {
    return { href: tab.href, kind: "screen" };
  }
  return tab.url === undefined ? undefined : { kind: "page", url: tab.url };
}

/** The tab an id names, open in any window or on this one's closed list. */
function tabHereAtom(id: string) {
  return atom((get) => {
    const open = get(windowTabsAtom).tabs;
    return (
      tabNamed(open, id) ??
      tabNamed(get(appTabsAtom).recentlyClosed.flatMap(closedTabsOf), id)
    );
  });
}

/**
 * The URL a link leads to, whole.
 *
 * Read in one pass by the same order a reader checks it in: the scheme, then
 * the host that decides where the click lands, then the path it asks that host
 * for. Only the host is at full strength, which is what lets a glance answer
 * the question without reading the rest.
 *
 * Credentials are muted along with the scheme rather than drawn as part of the
 * host, because they are chosen by whoever wrote the href and decide nothing
 * about where it goes. `https://github.com@evil.test/x` is the whole reason:
 * one bright run reads as a destination beginning with a name the reader
 * trusts, and dimming the `github.com@` leaves `evil.test` as the only thing
 * the glance lands on.
 *
 * Broken anywhere rather than between words. A URL is a single unbreakable
 * token, so a line that may only break at a space is a line that runs out past
 * the tooltip's own edge.
 */
function LinkDestination({ url }: { url: URL }) {
  const { authority, credentials, scheme, tail } = destinationParts(url);

  return (
    <p className="break-all" data-slot="link-destination">
      <span className="opacity-60">{`${scheme}${credentials}`}</span>
      {authority}
      <span className="opacity-60">{tail}</span>
    </p>
  );
}

/**
 * A link to an address, as a chip naming who the mail is for.
 *
 * A chip rather than a page's link and tooltip, because an address is already
 * the whole destination: there is nothing about it left to reveal, and the
 * thing worth saying is that clicking it opens a message rather than a page.
 */
function MailLink({
  address,
  children,
  className,
}: {
  address: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <EmailLink
      className={cn(INLINE_CHIP_CLASS_NAME, className)}
      draggable
      email={address}
      title={address}
    >
      <ChipBody
        icon={<EnvelopeSimpleIcon className={INLINE_CHIP_ICON_CLASS_NAME} />}
        leavesApp
      >
        {children}
      </ChipBody>
    </EmailLink>
  );
}

/**
 * The site's own icon, and nothing at all when the site has none.
 *
 * A stand-in glyph was the other option and says less than the space it takes:
 * a globe in front of a link is a picture of the word link. Where an icon
 * cannot be had, the label and its underline were already carrying the whole
 * message.
 *
 * Read the way every favicon is, from the app's own store, and a site found
 * this session to have none draws none at once: a transcript naming one host
 * repeatedly is the ordinary case, and each render after the first would
 * otherwise hold the width of an icon about to be taken away again.
 *
 * Shown the moment it loads, with no fade: main answers nearly every one from
 * its copy on disk, and a fade makes a gap of a few frames into a motion beside
 * every link of a chat being opened.
 */
export function SiteIcon({
  className,
  href,
}: {
  className?: string;
  href: string;
}) {
  const isIconless = useIsIconlessThisSession(href);
  const src = useFaviconUrl(href);

  if (isIconless) {
    return null;
  }

  return (
    <LegibleIcon
      alt=""
      // A reply is rendered as prose, and prose gives every image a margin of
      // over an em on each side. On a picture between two paragraphs that is
      // right; on an icon inside a sentence it is a line twice the height of
      // the ones around it. Important because the typography styles and a
      // utility class carry the same specificity, so the plain utility only
      // wins where prose was not applied in the first place -- which is to say,
      // everywhere the margin was already zero.
      className={cn(
        "my-0! size-4 shrink-0 rounded-xs align-middle",
        FAVICON_SCHEME_CLASS_NAME,
        className,
      )}
      onError={() => {
        markIconlessThisSession(href);
      }}
      src={src}
    />
  );
}

/**
 * A link written as its own address, drawn short. Copy Link on its menu gives
 * the whole address, and so does its tooltip.
 */
function TidyLabel({ tidy }: { tidy: TidyLink }) {
  return tidy.cut ? `${tidy.shown}…` : tidy.shown;
}

/** A label that is plain text, as a bare address always is. */
function textOf(children: ReactNode): string | undefined {
  const [only, ...others] = Children.toArray(children);
  return typeof only === "string" && others.length === 0 ? only : undefined;
}

/**
 * A link to a page: the site's icon, then the label.
 *
 * The sentence carries nothing else: a link in a reply is read inside a
 * conversation the reader is already following, the icon says which site it
 * leads to, and an address after every label is what makes a paragraph of
 * sources hard to read.
 *
 * One shape for all of them, whether the label is a sentence or the URL itself.
 * The alternative was a chip wherever the label happened to be exactly an
 * origin, and the rule deciding that was invisible to anyone who did not
 * already know it: two links a line apart, one boxed and one not, with nothing
 * on screen saying why. A label that is the address itself is drawn as the
 * page's title when the app's browser has opened the page, and short
 * ({@link TidyLabel}) otherwise, since the tooltip has the rest of it.
 *
 * The whole thing is one anchor, so a click anywhere on it opens the same URL,
 * and the label is wrapped in `bdi` so a right-to-left one cannot reorder
 * itself around what sits beside it.
 *
 * Hovering it gives up the full URL, path and query included, which is what a
 * browser puts in the status bar of a window this app does not have.
 * A tooltip is where it goes instead, and the delay in front of one is what
 * makes that bearable -- a pointer crossing a paragraph of links passes over
 * them rather than pausing on one, and only the pause is a question.
 */
function WebLink({
  children,
  className,
  href,
  title,
  ...props
}: React.ComponentProps<"a"> & { href: string }) {
  const url = webUrl(href);
  const label = textOf(children);
  const tidy = label === undefined ? undefined : tidyLink(href, label);
  // Only a title this computer already has. Nothing here asks a page for
  // one, which would tell whoever wrote the address that it was read; the
  // pages a person's own message links to are asked once when it is sent, and
  // the hosted Instrument pages a reply links to as its turn ends
  // (`link-titles.ts`).
  const { data: pageTitle } = useQuery(
    rpcClient.history.live.title.experimental_liveOptions({
      input: tidy ? { url: href } : skipToken,
    }),
  );
  const titled = pageTitle ? titleLabel(pageTitle, href) : undefined;
  // Held by the system's drag, as a link in a browser's page is, so it goes
  // to a page, a field or another app as well as to a tab.
  const dragProps = useContentDrag(
    url
      ? { kind: "link", title: pageTitle ?? label ?? "", url: href }
      : undefined,
  );

  const anchor = (
    <ExternalLink
      {...props}
      {...dragProps}
      className={cn(INLINE_LINK_CLASS_NAME, className)}
      href={href}
      // A Markdown title is the same hover, drawn by the OS a beat later. The
      // tooltip below says it instead, so the attribute stays only on the links
      // that get no tooltip; left on the rest, the two arrive stacked.
      title={url ? undefined : title}
    >
      {/* An image is an atomic inline, and the boundary between one and the
          text after it is an ordinary place to wrap, which left the icon
          behind at the end of the line above pointing at nothing. A break is
          refused where it belongs to this span and allowed again inside the
          label, so the icon keeps the label's first word and everything after
          that wraps as prose. */}
      <span className="whitespace-nowrap">
        {url && <SiteIcon className="mr-1 inline-block size-3.5" href={href} />}
        <bdi
          className={cn("whitespace-normal", INLINE_LINK_UNDERLINE_CLASS_NAME)}
        >
          {tidy && titled ? (
            titled
          ) : tidy ? (
            <TidyLabel tidy={tidy} />
          ) : (
            children
          )}
        </bdi>
      </span>
    </ExternalLink>
  );

  // Everything else that reaches here -- a relative href, a scheme this does
  // not recognize -- names no page, and repeating an href that is already the
  // label is not a destination anyone was missing.
  if (!url) {
    return anchor;
  }

  return (
    <OutsideHintTooltip
      app={{ url: href }}
      content={
        <>
          {title && <p className="mb-1">{title}</p>}
          <LinkDestination url={url} />
        </>
      }
      maxWidth="24rem"
    >
      {anchor}
    </OutsideHintTooltip>
  );
}
