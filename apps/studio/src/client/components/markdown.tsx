import { lookAtAtom, lookTargetOf } from "@/client/components/window/look-at";
import { appendToPromptAtom } from "@/client/atoms/prompt-value";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useComposerDraft } from "@/client/components/composer-draft-context";
import { FileOpenContext } from "@/client/components/file-open-context";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import { useImageArrival } from "@/client/hooks/use-image-arrival";
import { useWatchedFileUrl } from "@/client/hooks/use-watched-file-url";
import { pictureFileOf } from "@/client/components/markdown-editor/picture-file";
import { useTranscriptHostPaths } from "@/client/components/transcript/transcript-data";
import {
  destinationsOf,
  useBookmarkRow,
  useOutsideOf,
  useOpenGestures,
  useWindowPlaces,
  openClickGestures,
} from "@/client/hooks/use-open-target";
import { useBookmarkActions } from "@/client/bookmarks/actions";
import { fileAddressOf } from "@/shared/bookmark-address";
import { LinkRowItems } from "@/client/components/window/place-items";
import { FILE_SURFACES, linkMenuRows } from "@/shared/link-menu";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { isOtherAppLink } from "@/shared/app-links";
import { isSettingsLink, SETTINGS_LINK_SCHEMES } from "@/shared/settings-links";
import {
  APP_NAME_SLUG,
  APP_PROTOCOL,
  fileLinkOf,
  appAddressOfOpenPageLink,
  instrumentLinkOf,
  outsideLinkOf,
} from "@instrument-org/shared";
import {
  AGENT_CHART_LANGUAGE,
  AGENT_FILES_LANGUAGE,
  AGENT_MESSAGE_LANGUAGE,
  AGENT_NUMBERS_LANGUAGE,
  AGENT_PALETTE_LANGUAGE,
  AGENT_OPTIONS_LANGUAGE,
  AGENT_TIMELINE_LANGUAGE,
  isAddressableChatFilePath,
  isChatFileHref,
  chatFilePageFromHref,
  chatFilePathFromHref,
  isDriveHref,
  nameOfPath,
  type ChatId,
} from "@instrument-org/workspace/client";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { useSetAtom } from "jotai";
import {
  Children,
  type ComponentProps,
  createContext,
  isValidElement,
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import ReactMarkdown, {
  type Components,
  defaultUrlTransform,
  type ExtraProps,
  type Options,
  type UrlTransform,
} from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import remarkBreaks from "remark-breaks";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";

import { useHashLinkScroll } from "../hooks/use-hash-link-scroll";
import {
  getComputerFileUrl,
  hostPathOfComputerFileUrl,
} from "../lib/computer-file-url";
import { bracketPathLinkDestinations } from "../lib/bracket-path-link-destinations";
import {
  classifyImageSource,
  type ImageSourceKind,
  isFetchedImageKind,
  isImageKindAllowed,
  MARKDOWN_IMAGE_KINDS,
} from "../lib/image-policy";
import {
  BLOCKED_IMAGE_CHIP_CLASS,
  fileImageNotLoadedReason,
  IMAGE_NOT_LOADED,
  IMAGE_NOT_SHOWN,
  imageSourceHint,
  isWebImageSource,
  OPEN_IMAGE,
  WEB_IMAGE_NOT_LOADED,
} from "../lib/blocked-image";
import { fetchedImageSrc } from "../hooks/use-file-image-kinds";
import {
  containsMermaidFence,
  isMermaidLanguage,
  prefetchMermaid,
} from "../lib/mermaid";
import {
  closeArrivingMarkdown,
  withoutArrivingInlineOpener,
} from "../lib/arriving-inline-opener";
import { withoutArrivingTableHead } from "../lib/arriving-table-head";
import { firstDrawnIn, rehypeAnimateWords } from "../lib/rehype-animate-words";
import { remarkDropBreakAfterBr } from "../lib/remark-drop-break-after-br";
import {
  FRONT_MATTER_ID,
  remarkFrontMatterPanel,
} from "../lib/remark-front-matter-panel";
import { remarkHighlight } from "../lib/remark-highlight";
import { remarkObsidianEmbeds } from "../lib/remark-obsidian-embeds";
import { remarkWikilinks } from "../lib/remark-wikilinks";
import { numberedListsAfterText } from "../lib/numbered-lists-after-text";
import { splitMarkdownBlocks } from "../lib/split-markdown-blocks";
import { cn } from "../lib/utils";
import { AgentFilesBlock } from "./agent-files-block";
import { MarkdownCodeBlock } from "./code-block";
import { FileTypeIcon } from "./extend/file-system-icons";
import { FileActionsMenuItems } from "./file-actions-menu";
import { FrontMatter } from "./front-matter";
import {
  ChipBody,
  ChipButton,
  INLINE_CHIP_ICON_CLASS_NAME,
  InlineLink,
} from "./inline-link";
import { MarkdownTable } from "./markdown-table";
import { MiddleOrOptionClickOpens } from "./middle-or-option-click-opens";
import { PictureCard, PictureRows } from "./picture-card";
import { LONE_MAX_HEIGHT } from "./picture-rows-layout";
import { MarkdownChatContext } from "./markdown-chat-context";
import { ChecklistBox, ChecklistItem } from "./reply-blocks/checklist-item";
import { MermaidDiagram } from "./mermaid-diagram";
import { MessageFence } from "./message-card";
import { ChartBlock } from "./reply-blocks/chart-block";
import { normalizeMathDelimiters } from "./reply-blocks/normalize-math-delimiters";
import { normalizeReplyBlocks } from "./reply-blocks/normalize-reply-blocks";
import { type ReplyBlockName } from "./reply-blocks/names";
import { ColorPopover, ColorSwatch } from "./reply-blocks/color-swatch";
import { NumbersBlock } from "./reply-blocks/numbers-block";
import { PaletteBlock } from "./reply-blocks/palette-block";
import { shortcutAccelerator } from "./reply-blocks/parse-shortcut";
import { ShortcutKeys } from "./shortcut-keys";
import { OptionsBlock } from "./reply-blocks/options-block";
import { rehypeTableShape } from "./reply-blocks/rehype-table-shape";
import { rehypeUnbrokenInline } from "./reply-blocks/rehype-unbroken-inline";
import { remarkReplyAsides } from "./reply-blocks/remark-reply-asides";
import { ReplyBlockquote } from "./reply-blocks/reply-blockquote";
import { ReplyMarkdownContext } from "./reply-blocks/reply-markdown-context";
import { TimelineBlock } from "./reply-blocks/timeline-block";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { contextMenuComponents } from "./ui/menu-components";
import { displayPath } from "@/client/lib/path-utils";
import { readColor } from "@/client/lib/read-color";
import { OutsideHintTooltip } from "./outside-hint";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { WindowContext } from "./window/context";
import { type OpenAsk } from "./window/open-ask";

interface MarkdownProps {
  // Which bytes this text's file references are about; see
  // `MarkdownChatContext`.
  assetVersion?: string;
  /**
   * This markdown's own asset URL, when it is a file in the chat's folder rather
   * than a message.
   *
   * A file sits in a directory, so a relative image source in it means what a
   * browser would mean by it: `./chart.png` beside `work/report.md` is the
   * chart in `work/`. A message sits in no directory, so it passes nothing
   * here and its relative sources join from the chat's folder instead.
   */
  documentUrl?: string;
  // Drops the images the allow-list rejects instead of standing a chip in for
  // them. For markdown scraped from a page rather than authored for us: such a
  // page carries logos, badges, and tracker pixels by the dozen, the prose is
  // what the surface is for, and the full page is a click away through its own
  // source link.
  hideImages?: boolean;
  /**
   * The file on this computer this markdown is, or is part of (a notebook's
   * cell), when it is one. A web image its `imageKinds` take is then fetched
   * by main on the file's own channel URL rather than drawn by the renderer,
   * and a web image they refuse says why in the file's terms.
   */
  fileHostPath?: string;
  /**
   * Where an image in this markdown may point; see `lib/image-policy`.
   *
   * Defaults to everything markdown the agent wrote or the user did may reach,
   * allow-listed hosts and the chat's own files included. A file on this
   * computer passes `fileImageKinds` for its download mark, with
   * `fileHostPath`: a downloaded file draws only what it carries, since an
   * image is fetched the moment the file is opened, with no click in between,
   * which discloses an IP, confirms the file was read, and over a loopback
   * host reaches whatever else is listening on this machine.
   */
  imageKinds?: readonly ImageSourceKind[];
  // Fades each word in as it arrives, and is passed through to the constructs
  // that resolve their own contents; see `MarkdownChatContext`.
  isStreaming?: boolean;
  markdown: string;
  // Present only when rendered inside a chat. Enables the file's
  // right-click menu (Open in {App} / Save As… / Reveal / …); a left click
  // opens the file without it.
  chatId?: ChatId;
}

type PluginList = NonNullable<Options["rehypePlugins"]>;
type RemarkPluginList = NonNullable<Options["remarkPlugins"]>;

const emptyRemarkPluginList: RemarkPluginList = [];

const pluginsByBlock = new WeakMap<PluginList, Map<string, PluginList>>();

/**
 * A block's plugins with its own word split, which knows the words it drew
 * before, kept per plugin list and block so a settled block is a memo hit.
 * Kept here rather than in the component, whose render the React Compiler
 * would refuse to memoize over a cache it fills.
 */
function blockRehypePlugins(
  rehypePlugins: PluginList,
  wordScope: string,
  place: number,
): PluginList {
  let byBlock = pluginsByBlock.get(rehypePlugins);
  if (!byBlock) {
    byBlock = new Map();
    pluginsByBlock.set(rehypePlugins, byBlock);
  }
  const scope = `${wordScope}:${place}`;
  const known = byBlock.get(scope);
  if (known) {
    return known;
  }
  const plugins: PluginList = [
    ...rehypePlugins,
    [rehypeAnimateWords, { firstDrawn: firstDrawnIn(scope) }],
  ];
  byBlock.set(scope, plugins);
  return plugins;
}

// The parse extension first, so the block is a `yaml` node by the time the
// panel pass looks for one. A file's Obsidian image embeds are its pictures,
// its `[[Note]]` links are links and its `==words==` are highlighted, as the
// file editor reads them.
const fileRemarkPlugins: RemarkPluginList = [
  remarkFrontmatter,
  remarkFrontMatterPanel,
  remarkObsidianEmbeds,
  remarkWikilinks,
  remarkHighlight,
];

// Only `~~` strikes, as the file editor and Obsidian read it: `~5 min` is text.
const remarkGfmDoubleTilde: RemarkPluginList[number] = [
  remarkGfm,
  { singleTilde: false },
];

type FenceNode = NonNullable<ExtraProps["node"]>;

function containsMathSyntax(markdown: string) {
  return /```math\b|\\\(|\\\[|\\begin\{[a-z*]+\}|\$\$[\s\S]*?\$\$/.test(
    markdown,
  );
}

/**
 * What raw HTML is held to once `rehype-raw` has re-parsed it: an author's
 * `<details>` and a README's `<img width>` are drawn, while an `onerror`, a
 * `<script>`, or a `style` never reaches the renderer process. The markdown
 * here is not ours -- a model wrote it, or it is a `.md` file that arrived in a
 * download or a folder the user shared -- so the allow-list is what makes
 * parsing it at all safe.
 *
 * Six departures from the default. `file:` is how a model spells a link to a
 * file it just wrote, which `markdownUrlTransform` reduces to a path and
 * `ChatFileLink` then judges against the chat's folder and the folders it
 * reaches. The app's own
 * scheme is how a reply links a thing inside the app, a task or a memory,
 * which `InlineLink` draws as a chip and opens in the window rather than
 * handing to the OS.
 *
 * Then `data:` on a `src`, without which an embedded image is dropped by the
 * pass rather than by any policy: the default admits `http` and `https` there
 * and nothing else, and this pass runs over the whole document rather than only
 * the markup it re-parsed. So a notebook cell holding both a `<br>` and one of
 * its own attachments lost the attachment, which is the case attachments exist
 * for. What a `data:` src may actually carry is still the image policy's
 * question, one place rather than two, and the tag names below are what keep
 * this reaching an `<img>` rather than an `iframe`, an `embed`, or a `script`.
 *
 * A settings link (`shared/settings-links.ts`) keeps its href too, so a
 * reply's link to a pane of System Settings opens it, as the transform below
 * lets it in prose.
 *
 * And `picture` and `source` come off that tag list, leaving the `<img>` as the
 * only shape a picture takes here. A `<source srcset>` is fetched exactly as an
 * `<img src>` is, but it is not a `src` and so is a request no image policy
 * reads -- and `srcSet` carries no protocol list either, so the default admits
 * any host on it. Dropping the two elements keeps whatever `<img>` a `<picture>`
 * wrapped, which is the source that gets judged and drawn.
 *
 * And the marks `remarkReplyAsides` puts on an alert and its title and on a
 * quote's source line, which the pass would otherwise strip before the
 * blockquote renderer and the CSS read them.
 */
const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: [
      ...(defaultSchema.protocols?.href ?? []),
      "file",
      APP_NAME_SLUG,
      APP_PROTOCOL,
      ...Object.values(SETTINGS_LINK_SCHEMES).map((scheme) =>
        scheme.slice(0, -1),
      ),
    ],
    src: [...(defaultSchema.protocols?.src ?? []), "data"],
  },
  tagNames: [
    ...(defaultSchema.tagNames ?? []).filter(
      (tagName) => tagName !== "picture" && tagName !== "source",
    ),
    // A file's `==highlight==`, kept in a file with HTML in it too.
    "mark",
  ],
  attributes: {
    ...defaultSchema.attributes,
    blockquote: [...(defaultSchema.attributes?.blockquote ?? []), "dataAlert"],
    p: [
      ...(defaultSchema.attributes?.p ?? []),
      "dataAlertTitle",
      "dataQuoteSource",
    ],
  },
};

// Only a document carrying HTML this renderer would actually draw is worth
// re-parsing, which is why this reads the allow-list rather than looking for
// anything angle-bracketed. Prose holding `Array<string>` keeps rendering as
// itself: turning the parser on for it would cost the word, since an unknown
// tag is unwrapped rather than shown.
const rawHtmlPattern = new RegExp(
  `<!--|</?(?:${sanitizeSchema.tagNames.join("|")})(?=[\\s/>])`,
  "i",
);

// `rehype-slug` is what makes a link to a heading resolve to anything, so it
// runs for every document rather than waiting on the effect below -- an id that
// only appears on the second render is one a reader can click through first.
const baseRehypePlugins: PluginList = [
  rehypeSlug,
  rehypeTableShape,
  rehypeUnbrokenInline,
];

const nodeText = (node: FenceNode["children"][number]): string => {
  if (node.type === "text") {
    return node.value;
  }
  return node.type === "element" ? node.children.map(nodeText).join("") : "";
};

// A fence's info string is whatever the model wrote after the language, and the
// conventions in the wild are a bare path, ``` ```ts title="src/foo.ts" ```, and
// ``` ```ts:src/foo.ts ```. Anything else there -- a line range, a highlighter
// directive -- names no file, so a filename has to look like one.
const fenceFilename = (candidate: string | undefined): string | undefined => {
  const bare = /^(?:(?:file|filename|title)=)?["']?([^"'\s]+)["']?$/.exec(
    candidate?.trim() ?? "",
  )?.[1];
  return bare && /[^/]\.\w+$/.test(bare) ? bare : undefined;
};

// The `meta` mdast hands to hast for the rest of the info string. Read
// structurally rather than off the type: `ElementData` only carries the field
// where the plugin that sets it has been loaded for its types too.
const fenceMeta = (data: unknown): string | undefined =>
  data &&
  typeof data === "object" &&
  "meta" in data &&
  typeof data.meta === "string"
    ? data.meta
    : undefined;

interface Fence {
  code: string;
  filename?: string;
  language?: string;
}

const readFence = (node: FenceNode | undefined): Fence | undefined => {
  const code = node?.children.find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (code?.type !== "element") {
    return undefined;
  }

  const className = code.properties.className;
  const info = (Array.isArray(className) ? className.map(String) : [])
    .find((name) => name.startsWith("language-"))
    ?.slice("language-".length);
  // `lang:path` puts the filename where the language goes, which would
  // otherwise leave the block both unhighlighted and unlabeled.
  const [language, taggedFilename] = info?.split(":") ?? [];

  return {
    code: nodeText(code).replace(/\n$/, ""),
    filename: fenceFilename(taggedFilename ?? fenceMeta(code.data)),
    language: language || undefined,
  };
};

/**
 * The source of the block of a message still arriving, for the one construct
 * that has to read it: a fence, which is drawn the same whether or not it has
 * closed. Absent for every block that has stopped growing, and for a message
 * that has stopped arriving.
 */
const ArrivingBlockContext = createContext<string | undefined>(undefined);

/**
 * A block's source and the message's text in front of it, which a message
 * fence counts the cards like it ahead of itself from. `before` is empty for
 * a whole document and for a block with no message fence.
 */
const BlockTextContext = createContext({ before: "", markdown: "" });

// A fence's opening run, behind whatever indent or quote markers its container
// puts in front of each of its lines.
const FENCE_OPENER = /^[\s>]*(`{3,}|~{3,})/;

/**
 * Whether a fence is still waiting for its closing line.
 *
 * Markdown runs an unclosed fence to the end of the document, so the tree cannot
 * tell a block still arriving from a finished one: both are a `pre` holding
 * code. The source can. A fence that has closed ends on a line of its opening
 * character at least as long as the run that opened it.
 */
const isFenceOpen = (source: string, node: FenceNode | undefined) => {
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  if (start === undefined || end === undefined) {
    return false;
  }
  const [first = "", ...rest] = source.slice(start, end).trimEnd().split("\n");
  const opener = FENCE_OPENER.exec(first)?.[1];
  // Indented code has no fence to close.
  if (!opener) {
    return false;
  }
  const last = rest.at(-1)?.replace(/^[\s>]*/, "") ?? "";
  return !(
    last.length >= opener.length && last.replaceAll(opener.charAt(0), "") === ""
  );
};

/**
 * Whether a fence's opening line is still being written. Its info string, which
 * says what the block is (`files`, `mermaid`, a language), is only final once a
 * newline follows it, so until then the fence has nothing to draw: ``` ``` ```
 * is an empty block and ``` ```fi ``` one labeled `fi` on the way to `files`.
 */
const isFenceOpenerArriving = (source: string, node: FenceNode | undefined) => {
  const start = node?.position?.start.offset;
  return start !== undefined && !source.includes("\n", start);
};

/** Draws each reply block from its fence's body, by the fence's name. */
const REPLY_BLOCK_RENDERERS: ReadonlyMap<
  string,
  (fence: {
    code: string;
    isArriving: boolean;
    textBefore: () => string;
  }) => ReactNode
> = new Map(
  Object.entries({
    [AGENT_FILES_LANGUAGE]: ({ code, isArriving }) => (
      <AgentFilesBlock content={code} isArriving={isArriving} />
    ),
    [AGENT_MESSAGE_LANGUAGE]: ({ code, isArriving, textBefore }) => (
      <MessageFence
        code={code}
        isArriving={isArriving}
        textBefore={textBefore}
      />
    ),
    [AGENT_TIMELINE_LANGUAGE]: ({ code, isArriving }) => (
      <TimelineBlock content={code} isArriving={isArriving} />
    ),
    [AGENT_OPTIONS_LANGUAGE]: ({ code, isArriving }) => (
      <OptionsBlock code={code} isArriving={isArriving} />
    ),
    [AGENT_CHART_LANGUAGE]: ({ code, isArriving }) => (
      <ChartBlock code={code} isArriving={isArriving} />
    ),
    [AGENT_NUMBERS_LANGUAGE]: ({ code, isArriving }) => (
      <NumbersBlock code={code} isArriving={isArriving} />
    ),
    [AGENT_PALETTE_LANGUAGE]: ({ code, isArriving }) => (
      <PaletteBlock code={code} isArriving={isArriving} />
    ),
  } satisfies Record<
    ReplyBlockName,
    (fence: {
      code: string;
      isArriving: boolean;
      textBefore: () => string;
    }) => ReactNode
  >),
);

// Only the `pre` is told which code is which: an inline `code` element is
// indistinguishable from the one inside a fence when all you have is the
// element itself. Reading the fence from here is what lets a fence with no
// language be a block at all -- reached through `code`, it fell through to the
// inline branch, where a browser collapses its newlines into spaces.
const MarkdownPre: Components["pre"] = ({ children, node }) => {
  const arrivingSource = useContext(ArrivingBlockContext);
  const blockText = useContext(BlockTextContext);
  const fence = readFence(node);

  // Raw HTML can carry a `pre` that holds anything, and there is no fence to
  // read; whatever it holds has already been rendered.
  if (!fence) {
    return <pre>{children}</pre>;
  }

  if (
    arrivingSource !== undefined &&
    isFenceOpenerArriving(arrivingSource, node)
  ) {
    return null;
  }

  const isArriving =
    arrivingSource !== undefined && isFenceOpen(arrivingSource, node);

  const replyBlock =
    fence.language === undefined
      ? undefined
      : REPLY_BLOCK_RENDERERS.get(fence.language);
  if (replyBlock) {
    return replyBlock({
      code: fence.code,
      isArriving,
      textBefore: () =>
        blockText.before +
        blockText.markdown.slice(0, node?.position?.start.offset ?? 0),
    });
  }

  if (fence.language && isMermaidLanguage(fence.language)) {
    return <MermaidDiagram code={fence.code} language={fence.language} />;
  }

  return (
    <MarkdownCodeBlock
      code={fence.code}
      filename={fence.filename}
      isArriving={isArriving}
      language={fence.language}
    />
  );
};

// A file's front matter arrives as the `details` the remark pass marked with
// this id, holding the YAML as its text; see `remarkFrontMatterPanel`. The
// sanitize pass a document with raw HTML goes through prefixes every id, so
// both spellings name it. Any other `details` is an author's own.
const frontMatterIds = new Set([
  `${sanitizeSchema.clobberPrefix ?? ""}${FRONT_MATTER_ID}`,
  FRONT_MATTER_ID,
]);

const markdownDetails: Components["details"] = ({
  children,
  id,
  node,
  ref: _ref,
  ...props
}) => {
  if (id !== undefined && frontMatterIds.has(id) && node) {
    return <FrontMatter source={node.children.map(nodeText).join("")} />;
  }
  return (
    <details {...props} id={id}>
      {children}
    </details>
  );
};

// Native ordered-list markers sit outside the padding and grow leftward as the
// number's digit count rises, so past one digit they escape the message column.
// CSS can't size the gutter for this: it can't read the rendered number, and a
// manual `start` makes item count the wrong proxy (the largest number is
// `start + count - 1`). So compute the widest marker here and widen the gutter
// to fit, leaving native rendering (numbering, right-alignment, hanging indent)
// untouched.
const markdownOrderedList: Components["ol"] = ({
  children,
  node,
  ref: _ref,
  style,
  ...props
}) => {
  const itemCount =
    node?.children.filter(
      (child) => child.type === "element" && child.tagName === "li",
    ).length ?? 0;
  const firstNumber = typeof props.start === "number" ? props.start : 1;
  const digits = String(firstNumber + Math.max(0, itemCount - 1)).length;
  const paddingInlineStart = digits > 1 ? `${1 + digits * 0.5}em` : undefined;

  return (
    <ol
      {...props}
      style={paddingInlineStart ? { ...style, paddingInlineStart } : style}
    >
      {children}
    </ol>
  );
};

// CSS cannot tell an all-bold paragraph from a bold lead-in followed by a text
// node: `:only-child` only counts element siblings. Mark the exact parsed shape
// here so prose rhythm never promotes `**Priority:** ordinary text` into a
// section label. A bold sentence is the reply's answer set apart, not a label,
// and keeps a paragraph's rhythm. A bold line over the rest of its paragraph,
// `**Optional: Sintra**` and a line break, is a label over its own text.
const markdownParagraph = ({
  className,
  node,
  ...props
}: ComponentProps<"p"> & ExtraProps) => {
  const [first, second] = node?.children ?? [];
  const isBold = first?.type === "element" && first.tagName === "strong";
  const isSectionLabel =
    isBold &&
    node?.children.length === 1 &&
    !/[.!?]["”’)]*$/u.test(nodeText(first).trim());
  const opensWithLabel =
    isBold && second?.type === "element" && second.tagName === "br";

  return (
    <p
      {...props}
      className={cn(
        className,
        isSectionLabel && "markdown-section-label",
        opensWithLabel && "markdown-labeled-paragraph",
      )}
    />
  );
};

/**
 * The paragraph of a message: one that is pictures of the chat's files and
 * nothing else lays them out in rows that share a height, as a reply's files
 * block does, keyed by the source each was written with.
 */
const messageParagraph = (props: ComponentProps<"p"> & ExtraProps) => {
  const sources = picturesOnlyOf(props.node);
  if (sources === undefined) {
    return markdownParagraph(props);
  }
  const { children, className, node: _node, ...rest } = props;
  return (
    <p {...rest} className={className}>
      <PictureRows order={sources}>
        {/* The breaks between the pictures go: the rows say where a line ends. */}
        {Children.toArray(children).filter(
          (child) =>
            (typeof child !== "string" || child.trim() !== "") &&
            !(isValidElement(child) && child.type === "br"),
        )}
      </PictureRows>
    </p>
  );
};

/**
 * The sources of a paragraph that is pictures of the chat's files alone,
 * between line breaks and spaces; undefined for any other paragraph.
 */
const picturesOnlyOf = (node: MarkdownNode | undefined) => {
  const sources: string[] = [];
  for (const child of node?.children ?? []) {
    if (child.type === "text" && child.value.trim() === "") {
      continue;
    }
    if (child.type !== "element") {
      return;
    }
    if (child.tagName === "br") {
      continue;
    }
    const src = child.properties.src;
    if (
      child.tagName !== "img" ||
      typeof src !== "string" ||
      chatFilePathFromImageSrc(src) === undefined
    ) {
      return;
    }
    sources.push(src);
  }
  return sources.length > 0 ? sources : undefined;
};

// Renders a link to a file the agent produced as an interactive chip that opens
// the file in the artifact panel.
//
// Drawn from the path, with nothing asked of the server. What that trades away
// is the old behavior where a path matching no real file rendered as plain
// text: a hallucinated path is now a chip like any other. That is the better
// failure. Degrading to prose hid the fact that the reply claimed a file at
// all, while a chip that reports itself missing when clicked says what
// happened -- and is the only answer that can be right about a file deleted a
// minute after the message was written.
const ChatFileLink = ({
  children,
  className,
  href,
  place,
}: {
  children: ReactNode;
  className?: string;
  href: string;
  /** The place in a page's file the link named, its query and fragment. */
  place?: string;
}) => {
  const { chatId } = useContext(MarkdownChatContext);
  const filePath = chatFilePathFromHref(href);
  const filename = filePath.split("/").at(-1) ?? filePath;
  // A link to a page in a PDF opens the file there, and one to a place in a
  // page's file opens the page there.
  const page = chatFilePageFromHref(href);
  const atPage = {
    ...(page === undefined ? {} : { page }),
    ...(place === undefined ? {} : { place }),
  };
  const showChatFile = useShowChatFile();
  const placesOf = useWindowPlaces();
  const bookmarkRow = useBookmarkRow();
  const outsideOf = useOutsideOf();
  const { bookmarkOf } = useBookmarkActions();
  // A window with tabs gives the file a tab of its own on a middle or
  // modified click, and offers one in the menu.
  const hasTabs = useContext(WindowContext) !== null;
  const appendToPrompt = useSetAtom(appendToPromptAtom);
  const composerDraft = useComposerDraft();
  // Where the file is on the computer, which the drag and the menu act on.
  // Before the guard below, so the chip that turns out not to name a chat file
  // still asks in the same order every render.
  const isAddressable = isAddressableChatFilePath(filePath);
  const hostPath = useTranscriptHostPaths(
    isAddressable ? [filePath] : [],
    chatId,
  )[filePath];
  const dragProps = useFileDrag(hostPath ? { hostPath } : undefined);

  if (!isAddressable) {
    return <span className={className}>{children}</span>;
  }

  const show = (options: OpenAsk) => () => {
    showChatFile(filePath, { ...atPage, ...(hasTabs ? options : {}) });
  };
  // Its own app, once where it is on this computer is known.
  const outside =
    chatId && hostPath
      ? outsideOf({ kind: "path", path: hostPath })
      : undefined;
  const clicks = openClickGestures({
    open: show({}),
    openInFront: show({ gesture: "newTab" }),
    openInNewTab: show({ gesture: "background" }),
    ...(outside ? { openOutside: outside.run } : {}),
  });

  const chip = (
    <ChipButton
      className={className}
      onActivate={clicks.onClick}
      data-file-path={filePath}
      onAuxClick={clicks.onAuxClick}
      {...dragProps}
    >
      <ChipBody
        icon={
          <FileTypeIcon
            className={INLINE_CHIP_ICON_CLASS_NAME}
            fileName={filename}
          />
        }
      >
        {children}
      </ChipBody>
    </ChipButton>
  );

  // Where the file is, the home folder shortened to ~ as everywhere else.
  const withTooltip = (trigger: ReactElement) => (
    <OutsideHintTooltip
      app={outside?.app}
      content={
        <span className="break-all">{displayPath(hostPath ?? filePath)}</span>
      }
      maxWidth="24rem"
    >
      {trigger}
    </OutsideHintTooltip>
  );

  // A chip whose file is not known on this computer (no chat around it, as
  // in reasoning or a previewed Markdown file, or before the place is known)
  // still opens on a click and copies the path it names.
  if (!chatId || !hostPath) {
    return (
      <ContextMenu>
        {withTooltip(<ContextMenuTrigger asChild>{chip}</ContextMenuTrigger>)}
        <ContextMenuContent>
          <LinkRowItems
            components={contextMenuComponents}
            destinations={destinationsOf(
              linkMenuRows(
                "file",
                {
                  ...FILE_SURFACES.link,
                  hasSplits: false,
                  hasTabs: false,
                },
                { noun: "item" },
              ),
              {
                copy: {
                  run: () => {
                    void navigator.clipboard.writeText(filePath);
                  },
                },
                open: { run: show({}) },
              },
            )}
          />
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  const viewerFile: ViewerFile = {
    filename,
    hostPath,
    chatFile: { filePath, chatId },
    url: getComputerFileUrl({ hostPath }),
  };

  return (
    <ContextMenu>
      {withTooltip(<ContextMenuTrigger asChild>{chip}</ContextMenuTrigger>)}
      <ContextMenuContent>
        <FileActionsMenuItems
          altClickOpensOutside
          file={viewerFile}
          menuComponents={contextMenuComponents}
          onAddToChat={
            composerDraft
              ? () => {
                  appendToPrompt({ key: composerDraft, update: filePath });
                }
              : undefined
          }
          opening={
            hasTabs
              ? [
                  {
                    id: "open",
                    label: "Open",
                    run: () => {
                      showChatFile(filePath, atPage);
                    },
                  },
                  ...placesOf((options) => {
                    showChatFile(filePath, { ...options, ...atPage });
                  }),
                  bookmarkRow(
                    async () => ({
                      title: filename,
                      url: fileAddressOf(hostPath),
                    }),
                    { kept: bookmarkOf(fileAddressOf(hostPath)) },
                  ),
                ]
              : undefined
          }
        />
      </ContextMenuContent>
    </ContextMenu>
  );
};

// The elements a link written in markdown can never hold. An anchor holding one
// came out of raw HTML, and nearly always out of the HTML5 recovery of an `<a>`
// that was never closed -- a `<a href=` quoted inside a script, say -- which
// nests everything after it, to the end of the document, inside the link.
const BLOCK_TAGS = new Set([
  "blockquote",
  "details",
  "div",
  "dl",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

const holdsBlocks = (node: FenceNode | undefined): boolean =>
  node?.children.some(
    (child) => child.type === "element" && BLOCK_TAGS.has(child.tagName),
  ) ?? false;

const isAbsoluteImageSrc = (src: string) =>
  /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//");

// A relative source resolved against the document it sits in, held to that
// document's origin.
//
// Resolution cannot leave the origin on its own, and the check is there for the
// spellings that are not the path they look like: the URL parser reads a
// leading backslash as the start of an authority, so `\evil.test/p.png` against
// an http base is that host. Comparing the scheme and host that come out
// covers every such spelling at once, where a list of them would have to stay
// complete. Scheme and host rather than `origin`, which the parser gives as
// `null` for every URL on the app's own scheme, where a document is read from.
/** Whether a link is written against the document it is in: no scheme and no host of its own, and not a place in the same document. */
const isDocumentRelative = (href: string): boolean =>
  !/^[a-z][a-z0-9+.-]*:/i.test(href) &&
  !href.startsWith("//") &&
  !href.startsWith("#");

const resolveAgainstDocument = (
  src: string,
  documentUrl: string,
): string | undefined => {
  try {
    const base = new URL(documentUrl);
    const resolved = new URL(src, base);
    return resolved.protocol === base.protocol && resolved.host === base.host
      ? resolved.href
      : undefined;
  } catch {
    return undefined;
  }
};

const MarkdownLink = ({
  children,
  className,
  documentUrl,
  href,
  node,
  ...props
}: ComponentProps<"a"> &
  ExtraProps & {
    /** The document this markdown is, when it is a file, so a link written relative to it can be followed. */
    documentUrl?: string;
  }) => {
  const handleHashLinkClick = useHashLinkScroll();
  const openFile = useContext(FileOpenContext);

  // A link around blocks is the recovery case above, and every shape a link
  // takes here is inline: the file chip is a button that centers and clips
  // what it holds, and the web link a `nowrap` span. Drawn as one of those, a
  // document's whole tail comes out centered on one clipped line. The blocks
  // are what the author wrote; the anchor around them is what the parser
  // made of a stray tag, and it goes.
  if (holdsBlocks(node)) {
    return children;
  }

  // Whatever `urlTransform` refused arrives with its href emptied: a `file:` URL
  // that does not parse, a `javascript:` one. There is nothing left to open, and
  // an anchor with an empty href reads as a live link and does nothing.
  //
  // An anchor that never had an href is the other thing this shape covers: a
  // link target rather than a link, which is how a document written for another
  // renderer names a place in itself. Nothing to open there either, but the name
  // is the whole point of it, so the id comes along.
  if (!href) {
    return (
      <span className={className} id={props.id}>
        {children}
      </span>
    );
  }

  if (href.startsWith("#")) {
    return (
      // oxlint-disable-next-line studio/no-raw-anchor -- an in-page #anchor scrolls the document; ExternalLink would open it outside
      <a
        {...props}
        className={cn("cursor-pointer!", className)}
        href={href}
        onClick={handleHashLinkClick}
      >
        {children}
      </a>
    );
  }

  // A link a document wrote relative to itself names a file beside it, the
  // way a folder of notes links between its pages: followed where the
  // surface can open a file by its path, which lands it in the same tab.
  if (documentUrl && openFile && isDocumentRelative(href)) {
    const resolved = resolveAgainstDocument(href, documentUrl);
    const hostPath =
      resolved === undefined ? undefined : hostPathOfComputerFileUrl(resolved);
    if (hostPath !== undefined) {
      const clicks = openClickGestures({
        open: () => {
          openFile(hostPath, {});
        },
        openInFront: () => {
          openFile(hostPath, { gesture: "newTab" });
        },
        openInNewTab: () => {
          openFile(hostPath, { gesture: "background" });
        },
      });
      return (
        // oxlint-disable-next-line studio/no-raw-anchor -- a link the markdown handles itself, with its own click handler
        <a
          {...props}
          className={cn("cursor-pointer!", className)}
          href={href}
          onAuxClick={clicks.onAuxClick}
          onClick={(event) => {
            event.preventDefault();
            clicks.onClick(event);
          }}
          title={hostPath}
        >
          {children}
        </a>
      );
    }
  }

  // A file the app's own address or a `file:` URL names at a place in its
  // page, kept whole by `markdownUrlTransform` so the place comes with it.
  const fileLink = fileLinkOf(href) ?? placedFileUrlOf(href);
  if (fileLink?.place !== undefined) {
    return (
      <ChatFileLink
        className={className}
        href={shellSpelledDrive(fileLink.path)}
        place={fileLink.place}
      >
        {children}
      </ChatFileLink>
    );
  }

  if (isChatFileHref(href)) {
    return (
      <ChatFileLink className={className} href={href}>
        {children}
      </ChatFileLink>
    );
  }

  return (
    <InlineLink {...props} className={className} href={href}>
      {children}
    </InlineLink>
  );
};

// react-markdown's own URL filter drops every `data:` URI before a component
// ever sees it, so an embedded image silently rendered as nothing -- which is
// how a notebook's attachments arrive, and the only way they can arrive. This
// hands them back for `<img>` alone and decides nothing else: what a `data:`
// src may actually carry stays with `isImageAllowed` above, one place rather
// than two. A `data:` *link* is still dropped, because clicking one hands the
// URI to the OS via `shell.openExternal`, which an image never does, and so is
// a `data:` src anywhere but an `<img>` -- `iframe`, `embed`, and `script`
// carry one too, which is why the raw-HTML allow-list drops all three.
//
// `file:` is how a model spells a link to a file it just wrote, and the default
// transform drops the href whole rather than pass a scheme it does not know.
// Reduce such a URL to its path so it reaches `ChatFileLink` on the same terms
// as any other file reference. Passing it through instead only ever reaches
// `ExternalLink`, where the protocol allowlist refuses it: a blocked-link toast
// and a captured exception, never an opened file.
//
// A settings link, which opens a pane of the system's own settings where the
// person makes a change the agent cannot, is a scheme the default drops too,
// and passes whole for `openExternal` to judge. So does a link to another app
// by its own address (`slack://open`), which its chip asks main about.
//
// A link into the app is the same scheme the default drops, passed through
// whole for `InlineLink` to read: only an address that names something here
// goes, so one with a noun the app has no screen for is dropped as any unknown
// scheme is, rather than reaching the OS as a link to nothing. The one noun
// that names no screen, `file`, is reduced to its path the way a `file:` URL
// is, so it reaches `ChatFileLink` too, unless it names a place in the page
// (`?frame=2`), which a path cannot carry: that one passes whole, for
// `MarkdownLink` to hand the chip the path and the place apart, and so does
// a `file:` URL naming one (`#step-2`). A link to the website's open page
// that carries such an address (release notes write them, since GitHub drops
// the app's scheme) becomes that address, so it opens and looks like one.
const markdownUrlTransform: UrlTransform = (url, key, node) => {
  if (key === "src" && node.tagName === "img" && url.startsWith("data:")) {
    return url;
  }
  if (key === "href" && instrumentLinkOf(url)) {
    return url;
  }
  const appAddress = key === "href" ? appAddressOfOpenPageLink(url) : undefined;
  if (appAddress !== undefined) {
    return appAddress;
  }
  // Several tabs at once, a new tab group's link, which main reads.
  if (key === "href" && outsideLinkOf(url)?.kind === "files") {
    return url;
  }
  if (key === "href" && (isSettingsLink(url) || isOtherAppLink(url))) {
    return url;
  }
  const fileLink = key === "href" ? fileLinkOf(url) : undefined;
  if (fileLink !== undefined) {
    return fileLink.place === undefined
      ? shellSpelledDrive(fileLink.path)
      : url;
  }
  // A Windows drive path, whose `C:` the default reads as a scheme it does not
  // know and drops.
  if (key === "href" && isChatFileHref(url)) {
    return url;
  }
  // An image by its drive goes by the shell's spelling, which is how the
  // message's other images name a file. One on a network share is left to
  // the default: `//server/share` is how a URL names another host.
  if (key === "src" && isDriveHref(url)) {
    return chatFilePathFromHref(url);
  }
  if (!/^file:/i.test(url)) {
    return defaultUrlTransform(url);
  }
  if (key === "href" && placedFileUrlOf(url) !== undefined) {
    return url;
  }
  try {
    return shellSpelledDrive(new URL(url).pathname);
  } catch {
    return "";
  }
};

/**
 * A `file:` URL naming a place in its page (`#step-2`, `?frame=2`), as its
 * path, still escaped as the URL has it, and that place; nothing for one
 * naming none, which is a path alone.
 */
function placedFileUrlOf(
  url: string,
): undefined | { path: string; place: string } {
  const parsed = /^file:/i.test(url) ? URL.parse(url) : null;
  const place = parsed ? `${parsed.search}${parsed.hash}` : "";
  return parsed && place !== "" ? { path: parsed.pathname, place } : undefined;
}

// A file URL to a Windows file keeps the drive as its path's first segment,
// `/C:/Users/sam/a.md`, which no folder a conversation reaches is named by:
// those go by the shell's spelling of the drive, `/c/Users/sam/a.md`.
const shellSpelledDrive = (path: string) =>
  path.replace(
    /^\/([A-Za-z]):(?=\/|$)/,
    (_, drive: string) => `/${drive.toLowerCase()}`,
  );

/**
 * The stand-in for an image this surface does not fetch, and for one that
 * failed to arrive: an inline chip sized to what it says, so it flows with the
 * prose (a row of badges wraps as a row of chips) rather than interrupting it.
 * It names the image by its alt text and its source by host.
 *
 * A chip with a web source opens the image as a link in the same document
 * opens a page: the same trust that link already gets, since the reader sees
 * where it goes and the request is theirs, and it works for any host where
 * drawing the image inline would not. The tooltip says why the
 * picture is not simply shown, in the reader's terms.
 */
const BlockedImage = ({
  alt,
  failed,
  reason = WEB_IMAGE_NOT_LOADED,
  src,
}: {
  alt?: string;
  failed?: boolean;
  /** Why a web image is not drawn, in the reader's terms. */
  reason?: string;
  src?: string;
}) => {
  const gestures = useOpenGestures(
    { kind: "page", url: src ?? "" },
    { addReferral: false, isLink: true },
  );
  const hint = src ? imageSourceHint(src) : undefined;
  const isWebSource = isWebImageSource(src);
  const body = (
    <>
      <ImageIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{alt?.trim() || "Image"}</span>
      {hint && (
        <span className="max-w-48 min-w-0 truncate opacity-60">{hint}</span>
      )}
    </>
  );

  if (failed || !isWebSource) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={BLOCKED_IMAGE_CHIP_CLASS}>{body}</span>
        </TooltipTrigger>
        <TooltipContent>
          {failed ? IMAGE_NOT_LOADED : IMAGE_NOT_SHOWN}
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className={cn(
            BLOCKED_IMAGE_CHIP_CLASS,
            "cursor-pointer text-left hover:bg-muted hover:text-foreground",
          )}
          onAuxClick={gestures.onAuxClick}
          onClick={gestures.onClick}
          onContextMenu={gestures.onContextMenu}
          type="button"
        >
          {body}
        </button>
      </TooltipTrigger>
      <TooltipContent maxWidth="20rem">
        <p>{reason}</p>
        <p>{OPEN_IMAGE}</p>
        {src.length <= 300 && <p className="break-all opacity-70">{src}</p>}
      </TooltipContent>
    </Tooltip>
  );
};

/**
 * An image the message points at, which can turn out not to be there: an asset
 * pruned with its task, a path the model wrote from memory. Left alone that
 * draws as the browser's broken-image glyph, which names neither the image nor
 * what went wrong; the placeholder a blocked image already gets says both.
 *
 * The failure is held against the source that produced it, so a URL still
 * growing clears it as it goes.
 */
type MarkdownNode = NonNullable<ExtraProps["node"]>;
type MarkdownContent = MarkdownNode["children"][number];

/** The body cells of a table, wherever they sit under it. */
const bodyCellsOf = (node: MarkdownContent): MarkdownNode[] =>
  node.type !== "element"
    ? []
    : node.tagName === "td"
      ? [node]
      : node.children.flatMap(bodyCellsOf);

/** Whether `node` is a picture, or a link around one and nothing else. */
const isPicture = (node: MarkdownContent): boolean =>
  node.type === "element" &&
  (node.tagName === "img" ||
    (node.tagName === "a" &&
      node.children.length > 0 &&
      node.children.every(isPicture)));

/**
 * Whether every body cell of a table is a picture alone, as a before and
 * after side by side, which lays out as columns of one width.
 */
const isPictureTable = (node: MarkdownNode | undefined): boolean => {
  const cells = node ? bodyCellsOf(node) : [];
  return (
    cells.length > 0 &&
    cells.every((cell) => {
      const content = cell.children.filter(
        (child) => child.type !== "text" || child.value.trim() !== "",
      );
      return content.length > 0 && content.every(isPicture);
    })
  );
};

const MarkdownImage = ({
  alt,
  className,
  filePath,
  layoutKey,
  onClick,
  src,
  ...props
}: Omit<React.ImgHTMLAttributes<HTMLImageElement>, "onClick"> & {
  // The task-relative path behind the embed, when there is one: the picture
  // is then read from where that file is on the computer, once known. An
  // embed can just as well point at a real URL, which names no file to hand
  // anyone, and arrives as `src` alone.
  filePath?: string;
  /** The source as written, which the picture's rows know it by. */
  layoutKey?: string;
  onClick?: (
    event: React.MouseEvent<HTMLImageElement>,
    hostPath?: string,
  ) => void;
}) => {
  const { assetVersion, isStreaming, chatId } = useContext(MarkdownChatContext);
  const [failedSrc, setFailedSrc] = useState<null | string>(null);
  const hostPath = useTranscriptHostPaths(filePath ? [filePath] : [], chatId)[
    filePath ?? ""
  ];
  const dragProps = useFileDrag(hostPath ? { hostPath } : undefined);
  const showChatFile = useShowChatFile();
  // A document's picture on this computer, at each version of its file, so
  // one written after the document, or written over since, shows as it is
  // now rather than as the window first loaded it.
  const documentPictureSrc = useWatchedFileUrl(
    filePath === undefined && src !== undefined
      ? pictureFileOf(src)
      : undefined,
  );
  const resolvedSrc =
    filePath === undefined
      ? (documentPictureSrc ?? src)
      : hostPath
        ? getComputerFileUrl({ hostPath, version: assetVersion })
        : undefined;

  if (resolvedSrc === undefined) {
    // A task path not yet placed on the computer, or one the task cannot
    // reach: nothing to draw yet, and nothing to fail on.
    return null;
  }
  if (filePath !== undefined && hostPath && chatId !== undefined) {
    // A picture of one of the chat's files is the card a files block draws
    // for it, and opens the same way, in a tab beside the chat.
    const file: ViewerFile = {
      chatFile: { chatId, filePath },
      filename: nameOfPath(filePath),
      hostPath,
      url: resolvedSrc,
    };
    return (
      <MiddleOrOptionClickOpens
        target={{ chatId, kind: "path", path: filePath }}
      >
        <PictureCard
          alt={alt}
          file={file}
          isStreaming={isStreaming}
          layoutKey={layoutKey ?? filePath}
          onOpen={() => {
            showChatFile(filePath);
          }}
        />
      </MiddleOrOptionClickOpens>
    );
  }
  if (resolvedSrc === failedSrc) {
    // Half a URL fails the same way a missing file does, and until the text
    // settles there is no telling which this is. Named by the path the reply
    // wrote where there is one: the channel's own address says nothing a
    // person would recognize.
    return isStreaming ? null : (
      <BlockedImage
        alt={alt}
        failed
        src={filePath ?? layoutKey ?? resolvedSrc}
      />
    );
  }

  return (
    <ArrivingImage
      {...props}
      alt={alt}
      holdsRoom={chatId !== undefined && /^https?:/i.test(resolvedSrc)}
      className={cn("max-w-full cursor-pointer! rounded-md", className)}
      onClick={(event) => {
        onClick?.(event, hostPath ?? undefined);
      }}
      onError={() => {
        setFailedSrc(resolvedSrc);
      }}
      src={resolvedSrc}
      {...dragProps}
    />
  );
};

/**
 * An image held invisible until all of it has arrived, then faded in. A
 * picture read from the computer comes over the app's own protocol, which
 * the main process answers a piece at a time, and Chromium draws each piece
 * as it lands: left showing, a large one fills in top to bottom in bands.
 * Its box takes the picture's size as soon as the first bytes say what it
 * is, so the text around it moves once, before anything is seen.
 *
 * A picture from the web can take seconds to say, often after the reply has
 * gone on below it, so one that `holdsRoom` stands in the column's width at
 * 3:2 from the start (`PLACEHOLDER_RATIO`, the shape a picture card takes
 * before its own is known), no taller than a lone picture card, and once
 * loaded keeps that height and narrows to its own shape. Only a picture
 * shorter than that, or wider than the column allows, moves what is under it.
 */
function ArrivingImage({
  className,
  holdsRoom = false,
  src,
  style,
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement> & {
  holdsRoom?: boolean;
  src: string;
}) {
  const { attach, className: arrivalClassName, onLoad } = useImageArrival(src);
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const isHolding = holdsRoom && loadedSrc !== src;
  return (
    <img
      {...props}
      className={cn(
        className,
        arrivalClassName,
        isHolding && "aspect-3/2 w-full bg-muted",
      )}
      onLoad={() => {
        setLoadedSrc(src);
        onLoad();
      }}
      ref={attach}
      src={src}
      style={holdsRoom ? { ...style, maxHeight: LONE_MAX_HEIGHT } : style}
    />
  );
}

/**
 * Where an `![](...)` source points, and which kind the allow-list judges it
 * as.
 *
 * A source naming an origin is left as it is for the allow-list to read: an
 * http, https, data, or blob URL, and a protocol-relative one. Everything else
 * is a path inside the chat's folder, resolved either against the document this markdown
 * is (`documentUrl`, the browser's own semantics for a relative URL) or from
 * the chat's folder, which is where a message's file references start. Both cover
 * a bare `work/x.png` as well as `./` and `../`.
 *
 * The kind of a source the document resolved is read before it is resolved,
 * because the URL that comes out cannot say what went in. A path joined to the
 * document's own origin reaches only what the reader already opened the file
 * from; an origin the document named itself reaches whatever host its author
 * picked, which over a loopback host is every port on this
 * machine. In a file someone else wrote those are different questions, and they
 * resolve to the same shape.
 */
const resolveImageSource = (
  src: string | undefined,
  { documentUrl }: Pick<MarkdownProps, "documentUrl">,
): { kind: ImageSourceKind; src: string | undefined } => {
  if (!src || isAbsoluteImageSrc(src)) {
    return { kind: classifyImageSource(src), src };
  }
  if (documentUrl) {
    const resolved = resolveAgainstDocument(src, documentUrl);
    return resolved
      ? { kind: "task-relative", src: resolved }
      : { kind: "rejected", src };
  }
  // A message's path is left as the path, a bare `work/chart.png` included:
  // the image places it on the computer itself, once the task's layout has
  // said where that is.
  return { kind: "task-relative", src };
};

/**
 * The chat file an `![](...)` embed points at, for the surfaces that act on the
 * file rather than on the picture.
 *
 * Written against the source as authored rather than the resolved asset URL:
 * the path is what the rest of the app names a file by, and reading it back out
 * of a URL means re-deriving something we were handed.
 */
const chatFilePathFromImageSrc = (src: string | undefined) => {
  if (!src || isAbsoluteImageSrc(src)) {
    return undefined;
  }
  // The parser percent-encodes what it hands over, so a space in the path
  // arrives as `%20`.
  const filePath = chatFilePathFromHref(src);
  return isAddressableChatFilePath(filePath) ? filePath : undefined;
};

/**
 * A code span. Words written as a shortcut (`Cmd+Shift+4`) are drawn as keys
 * in this system's spelling, and words written as a color the browser reads
 * (`#2563EB`, `oklch(0.62 0.19 259)`) get a swatch in front, which opens the
 * color's card. A fence never comes here: `MarkdownPre` draws it whole.
 */
const MarkdownCode: Components["code"] = ({ children, node, ...props }) => {
  const css = node ? nodeText(node).trim() : "";
  const shortcut = shortcutAccelerator(css);
  if (shortcut) {
    return <ShortcutKeys accelerator={shortcut} />;
  }
  const color = readColor(css);
  if (!color) {
    return <code {...props}>{children}</code>;
  }
  return (
    <code {...props}>
      <ColorPopover
        className="mr-[0.35em] inline-flex align-[-0.0625em]"
        color={color}
        css={css}
      >
        <ColorSwatch className="size-[0.8125em]" css={css} />
      </ColorPopover>
      {children}
    </code>
  );
};

/** A cell's or a label's words, without the paragraph Markdown wraps them in. */
const inlineParagraph: Components["p"] = ({ children }) => <>{children}</>;

/**
 * A cell's words read as words: a cell that starts like a list item, a heading
 * or a quote (`1. Linden Ave 3B`) would otherwise parse as that block.
 */
const escapeBlockStart = (text: string) =>
  text
    .replace(/^(\s*)(\d+)([.)])(?=\s)/, "$1$2\\$3")
    .replace(/^(\s*)([-*+#>])(?=\s|#)/, "$1\\$2");

/**
 * A table drawn in the shape `rehypeTableShape` read off its cells, once it
 * is whole. A table still arriving is the last thing in the block still
 * growing, and its shape would change with each row (records turning into a
 * scroller at the seventh, a fit that grows with a wider cell, a bold last
 * row read as a total until the next one lands), so until then it is the
 * plain table, and the shape is applied once the block closes.
 */
const MarkdownShapedTable: Components["table"] = ({ children, node }) => {
  const arrivingSource = useContext(ArrivingBlockContext);
  const end = node?.position?.end.offset;
  const isArriving =
    arrivingSource !== undefined &&
    end !== undefined &&
    arrivingSource.slice(end).trim() === "";
  const fit = Number(node?.properties.dataFit ?? 0);
  const narrow = node?.properties.dataNarrow;
  return (
    <MarkdownTable
      hasBars={!isArriving && node?.properties.dataBars !== undefined}
      isPictures={isPictureTable(node)}
      narrow={
        !isArriving && fit > 0 && (narrow === "records" || narrow === "scroll")
          ? { fit, shape: narrow }
          : undefined
      }
    >
      {children}
    </MarkdownTable>
  );
};

/**
 * One block of a message, or a whole document when it is not being split.
 *
 * Memoized on its own text, which is the point of the whole arrangement: a
 * block behind the one still arriving is handed the same string and the same
 * plugins on every chunk, so it is neither reparsed nor rebuilt into React
 * elements.
 *
 * This `memo` and the `useMemo`s that keep its props referentially stable are
 * load-bearing, which is worth saying plainly because the compiler makes that
 * kind of memoization unnecessary nearly everywhere else in this app and the
 * reflex is to delete it. Measured over a 32 KB reply arriving in chunks, cost
 * per chunk: 38.9 ms not split, 11.4 ms split as written, and **74.7 ms split
 * with the memoization removed** -- twice the cost of not splitting at all,
 * because a document is then parsed once per block on every chunk instead of
 * once. The compiler cannot reach it: `blocks.map` builds fresh elements every
 * render, so without a memo boundary holding stable props there is nothing to
 * tell React that the block three back is the one it already has.
 */
const MarkdownBlock = memo(function MarkdownBlock({
  before = "",
  components,
  isArriving,
  markdown,
  rehypePlugins,
  remarkPlugins,
}: {
  /** The message's text in front of this block; see `BlockTextContext`. */
  before?: string;
  components: Components;
  /** The block of a message still arriving that is still growing; see `ArrivingBlockContext`. */
  isArriving: boolean;
  markdown: string;
  rehypePlugins: PluginList;
  remarkPlugins: RemarkPluginList;
}) {
  // Provided either way, so a block that stops growing keeps the tree it has
  // rather than being remounted under a different parent, which would reset
  // whatever a reader had done to its code blocks.
  return (
    <ArrivingBlockContext value={isArriving ? markdown : undefined}>
      <BlockTextContext value={{ before, markdown }}>
        <ReactMarkdown
          components={components}
          rehypePlugins={rehypePlugins}
          remarkPlugins={remarkPlugins}
          urlTransform={markdownUrlTransform}
        >
          {markdown}
        </ReactMarkdown>
      </BlockTextContext>
    </ArrivingBlockContext>
  );
});

// A streaming message's settled blocks with their math read, by block. Every
// block before the arriving one comes back on every chunk unchanged, and
// reading its math may take a parse, so each is read once.
const blockMath = new Map<string, string>();
const BLOCK_MATH_MAX = 256;

const settledMathOf = (block: string) => {
  const known = blockMath.get(block);
  if (known !== undefined) {
    return known;
  }
  const read = normalizeMathDelimiters(block);
  if (blockMath.size >= BLOCK_MATH_MAX) {
    blockMath.delete(blockMath.keys().next().value ?? "");
  }
  blockMath.set(block, read);
  return read;
};

/**
 * How many blocks gone from the front of `before` the split `after` starts
 * past: text that keeps only its end as more arrives (a file's last lines on
 * the live card) loses whole blocks there. Read from the first settled block
 * of `after` found in `before`, or the arriving one continuing `before`'s
 * last; 0 when nothing matches.
 */
function blocksDropped(
  before: readonly string[] | undefined,
  after: readonly string[] | undefined,
): number {
  if (!before || !after) {
    return 0;
  }
  for (let index = 0; index < after.length - 1; index += 1) {
    const at = before.indexOf(after[index] ?? "", index);
    if (at !== -1) {
      return at - index;
    }
  }
  const last = before.at(-1);
  return after.length === 1 &&
    before.length > 1 &&
    last !== undefined &&
    after[0]?.startsWith(last)
    ? before.length - 1
    : 0;
}

/** The HTML parser behind `rehype-raw`, loaded the first time a document has HTML. */
const loadRawHtml = () => import("rehype-raw");
/** What a document with math needs, loaded the first time one has some. */
const loadMath = () =>
  Promise.all([
    import("rehype-katex"),
    import("remark-math"),
    import("katex/dist/katex.min.css"),
  ]);

/**
 * Markdown's elements, to be drawn inside a `Prose` (`prose.tsx`), which sets the
 * one text size and heading scale they all follow.
 *
 * Nothing rendered here sets a font size of its own (`text-sm`, a rem): every
 * size is relative, so a surface changes the size of all of it by changing
 * its own, and one that is not stays put when the surface shrinks and sticks
 * out of a smaller sentence. A component that also renders outside Markdown
 * (a chip) follows the same rule and takes its size from its parent there too.
 */
export const Markdown = memo(
  ({
    assetVersion,
    documentUrl,
    fileHostPath,
    hideImages,
    imageKinds = MARKDOWN_IMAGE_KINDS,
    isStreaming,
    markdown: written,
    chatId,
  }: MarkdownProps) => {
    // A message's blocks may be wrapped as a directive or a tag, which are
    // read as the fence the renderer draws, and its math may be delimited in
    // ways the parser does not read (`normalizeMathDelimiters`); a document is
    // drawn as written. While a message streams, its math is read block by
    // block below, so a block that has stopped growing is read once.
    const prepared = useMemo(
      () =>
        numberedListsAfterText(
          bracketPathLinkDestinations(
            documentUrl
              ? written
              : normalizeReplyBlocks(written, { streaming: isStreaming }),
          ),
        ),
      [documentUrl, isStreaming, written],
    );
    const markdown = useMemo(
      () =>
        documentUrl || isStreaming
          ? prepared
          : normalizeMathDelimiters(prepared),
      [documentUrl, isStreaming, prepared],
    );
    const setLookAt = useSetAtom(lookAtAtom);
    const [rehypePlugins, setRehypePlugins] =
      useState<PluginList>(baseRehypePlugins);
    const [remarkPlugins, setRemarkPlugins] = useState<RemarkPluginList>(
      emptyRemarkPluginList,
    );
    /**
     * The blocks a message still arriving is drawn as, and nothing once it has
     * settled.
     *
     * Re-parsing the whole message on every chunk costs a turn the square of
     * its own length, because the parse starts from the beginning each time and
     * there are as many parses as there are chunks. A closed block is never
     * reopened by later text, so only the last one can have changed and the
     * rest are already right; drawn as separate memoized children, they are
     * neither reparsed nor rebuilt.
     *
     * A message that has stopped arriving goes back to being one document, and
     * that is the whole of why splitting is safe to do here. Everything a split
     * cannot get right is a thing that resolves across blocks -- a heading id
     * deduplicated against the headings before it, a footnote, a link
     * reference definition -- and none of it is being read while the words are
     * still landing. The last chunk of a turn buys the correct reading of all
     * of it for one whole-document parse, which is what the old code paid on
     * every chunk.
     */
    const blocks = useMemo(
      () =>
        isStreaming
          ? splitMarkdownBlocks(markdown).map((block, index, all) =>
              documentUrl
                ? block
                : index === all.length - 1
                  ? normalizeMathDelimiters(block)
                  : settledMathOf(block),
            )
          : undefined,
      [documentUrl, isStreaming, markdown],
    );
    // Where the first block is among every block this text has had, so a
    // block keeps its key and its word memory when blocks ahead of it are
    // cut away, and nothing already shown is drawn or faded in again.
    const [split, setSplit] = useState({ blocks, first: 0 });
    if (blocks !== split.blocks) {
      setSplit({
        blocks,
        first: split.first + blocksDropped(split.blocks, blocks),
      });
    }
    const needsMath = useMemo(
      () =>
        blocks ? blocks.some(containsMathSyntax) : containsMathSyntax(markdown),
      [blocks, markdown],
    );
    const needsRawHtml = useMemo(
      () => rawHtmlPattern.test(markdown),
      [markdown],
    );
    const needsMermaid = containsMermaidFence(markdown);

    const handleImageClick = useCallback(
      (event: React.MouseEvent<HTMLImageElement>, hostPath?: string) => {
        const src = event.currentTarget.src;
        const alt = event.currentTarget.alt || "image";
        if (src) {
          // Where the file is rides along so the panel can act on it and not
          // just draw it. Absent for an embed pointing at a real URL, where
          // there is no file to act on.
          setLookAt(lookTargetOf({ filename: alt, hostPath, url: src }));
        }
      },
      [setLookAt],
    );

    useEffect(() => {
      let isCancelled = false;

      async function loadPlugins() {
        // A document that needs neither optional bundle settles on the module
        // constants the state was initialized with. The references matter, not
        // just the contents: react-markdown re-parses the whole document on
        // every render, and only an `Object.is`-equal state lets React skip
        // the re-render, so a fresh-but-identical array here would parse every
        // plain message twice.
        if (!needsRawHtml && !needsMath) {
          setRehypePlugins(baseRehypePlugins);
          setRemarkPlugins(emptyRemarkPluginList);
          return;
        }

        const nextRehypePlugins: PluginList = [];
        const nextRemarkPlugins: RemarkPluginList = [];

        // The HTML parser behind `rehype-raw` is the largest thing this
        // component can pull in, so it waits for a document that has HTML in
        // it. Sanitizing is only meaningful over a tree it has re-parsed, so
        // the pair goes in together.
        if (needsRawHtml) {
          const { default: rehypeRaw } = await loadRawHtml();

          nextRehypePlugins.push(rehypeRaw, [rehypeSanitize, sanitizeSchema]);
        }

        // After the sanitize pass, so the ids it generates are the ones a
        // heading link in the same document was written against rather than
        // the clobber-prefixed spelling.
        nextRehypePlugins.push(...baseRehypePlugins);

        if (needsMath) {
          const [{ default: rehypeKatex }, { default: remarkMath }] =
            await loadMath();

          nextRehypePlugins.push(rehypeKatex);
          // Single dollars are read by Pandoc's rule before parsing
          // (`normalizeMathDelimiters`), which tells math from amounts.
          nextRemarkPlugins.push([remarkMath, { singleDollarTextMath: false }]);
        }

        if (isCancelled) {
          return;
        }

        setRehypePlugins(nextRehypePlugins);
        setRemarkPlugins(nextRemarkPlugins);
      }

      void loadPlugins();

      return () => {
        isCancelled = true;
      };
    }, [needsMath, needsRawHtml]);

    // The diagram renderer is not a plugin, so it loads on its own schedule —
    // but on the same terms as the math bundle above: a chunk that only
    // markdown carrying a diagram is allowed to pull in. Starting here rather
    // than waiting for `MermaidDiagram` to mount overlaps the download with the
    // rest of the fence streaming in.
    useEffect(() => {
      if (needsMermaid) {
        prefetchMermaid();
      }
    }, [needsMermaid]);

    // The word split goes last, after everything that reads the text of a node
    // whole: the HTML `rehype-raw` re-parses, the formulas `rehype-katex`
    // consumes. It leaves the pipeline the moment the text settles, so a
    // finished message carries no spans at all.
    //
    // Every block carries it rather than only the one still arriving. A block
    // that lost its spans as the next one opened would drop whatever words were
    // mid-fade straight to full opacity, and since a block is memoized the
    // plugin runs over it once either way.
    const streamingRehypePlugins = useMemo(
      () =>
        isStreaming ? [...rehypePlugins, rehypeAnimateWords] : rehypePlugins,
      [isStreaming, rehypePlugins],
    );

    // A block's own word split, which knows the words it drew before: one
    // mounted again because the markup around it changed shape (a link's
    // address closing, a list turning loose) is not faded in a second time.
    // Scoped per message, or per instance for one with no asset version.
    const instanceId = useId();
    const wordScope = assetVersion ?? instanceId;

    // Held apart from the render so a block that has not changed is a memo hit
    // rather than a re-parse; see `MarkdownBlock`.
    const components = useMemo<Components>(
      () => ({
        a: (props) => <MarkdownLink {...props} documentUrl={documentUrl} />,
        blockquote: ReplyBlockquote,
        code: MarkdownCode,
        details: markdownDetails,
        img: ({ alt, className, node: _node, ref: _ref, src, ...props }) => {
          const image = resolveImageSource(src, { documentUrl });
          // A file's web image is fetched by main, never by the renderer.
          const fetched =
            fileHostPath === undefined
              ? undefined
              : fetchedImageSrc(image.src, {
                  hostPath: fileHostPath,
                  kinds: imageKinds,
                });
          if (
            !isImageKindAllowed(image.kind, imageKinds) ||
            (fileHostPath !== undefined &&
              isFetchedImageKind(image.kind) &&
              fetched === undefined)
          ) {
            return hideImages ? null : (
              <BlockedImage
                alt={alt}
                reason={
                  fileHostPath !== undefined && image.src !== undefined
                    ? fileImageNotLoadedReason(image.src)
                    : undefined
                }
                src={image.src}
              />
            );
          }
          // A document's source is written against the directory the
          // document is in, so it names no path the rest of the app could
          // resolve; only a message's is a path in the chat's folder.
          const filePath = documentUrl
            ? undefined
            : chatFilePathFromImageSrc(src);
          return (
            <MarkdownImage
              {...props}
              alt={alt}
              className={className}
              filePath={filePath}
              layoutKey={src}
              onClick={handleImageClick}
              src={fetched ?? image.src}
            />
          );
        },
        input: ChecklistBox,
        li: ChecklistItem,
        ol: markdownOrderedList,
        p: documentUrl ? markdownParagraph : messageParagraph,
        pre: MarkdownPre,
        table: MarkdownShapedTable,
      }),
      [documentUrl, fileHostPath, handleImageClick, hideImages, imageKinds],
    );

    // Front matter is a thing files have and messages do not: a model's reply
    // that opens with a rule is a reply that opens with a rule.
    const remarkPluginList = useMemo(
      () => [
        remarkGfmDoubleTilde,
        remarkBreaks,
        remarkDropBreakAfterBr,
        remarkReplyAsides,
        ...(documentUrl ? fileRemarkPlugins : emptyRemarkPluginList),
        ...remarkPlugins,
      ],
      [documentUrl, remarkPlugins],
    );

    const parser = useMemo(
      () => ({
        components,
        rehypePlugins: streamingRehypePlugins,
        remarkPlugins: remarkPluginList,
      }),
      [components, remarkPluginList, streamingRehypePlugins],
    );

    // What a block's own parts are drawn with: the reply's parser, and for a
    // cell or a label the same without the paragraph around its words. A
    // block's text sits outside the reply's pre-pass, so a path with spaces in
    // a link there is bracketed here.
    const replyMarkdown = useMemo(() => {
      const inline = {
        ...parser,
        components: { ...parser.components, p: inlineParagraph },
      };
      return {
        block: (text: string) => (
          <MarkdownBlock
            {...parser}
            isArriving={false}
            markdown={bracketPathLinkDestinations(text)}
          />
        ),
        inline: (text: string) => (
          <MarkdownBlock
            {...inline}
            isArriving={false}
            markdown={bracketPathLinkDestinations(escapeBlockStart(text))}
          />
        ),
      };
    }, [parser]);

    return (
      <MarkdownChatContext value={{ assetVersion, isStreaming, chatId }}>
        <ReplyMarkdownContext value={replyMarkdown}>
          {blocks === undefined ? (
            <MarkdownBlock {...parser} isArriving={false} markdown={markdown} />
          ) : (
            blocks.map((block, index) => (
              <MarkdownBlock
                {...parser}
                before={
                  // Only a block with a message fence reads it, and a string
                  // that stays equal keeps the block from being drawn again.
                  block.includes(AGENT_MESSAGE_LANGUAGE)
                    ? blocks.slice(0, index).join("\n\n")
                    : undefined
                }
                isArriving={index === blocks.length - 1}
                rehypePlugins={blockRehypePlugins(
                  rehypePlugins,
                  wordScope,
                  split.first + index,
                )}
                // A block only changes identity by being the one still growing,
                // whose contents have changed anyway, or by blocks ahead of it
                // being cut away, which `split.first` counts.
                key={split.first + index}
                markdown={
                  // `remend` closes what the text stops in the middle of -- an
                  // unterminated fence, a bold with only its opening `**`; see
                  // `closeArrivingMarkdown`. Only
                  // the last block can be stopped in the middle of anything, and
                  // the repair walks the whole string it is given once per
                  // construct it knows, several of those walks quadratically.
                  index === blocks.length - 1
                    ? closeArrivingMarkdown(
                        withoutArrivingInlineOpener(
                          withoutArrivingTableHead(block),
                        ),
                      )
                    : block
                }
              />
            ))
          )}
        </ReplyMarkdownContext>
      </MarkdownChatContext>
    );
  },
);

Markdown.displayName = "Markdown";
