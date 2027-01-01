import {
  AppMention,
  AppMenuRow,
  type ComposerApp,
  type ComposerProject,
  ProjectMention,
  ProjectMenuRow,
} from "@/client/components/app-mention";
import { afterNextPaint } from "@/client/lib/tab-view-state";
import { setComposer } from "@/client/lib/type-to-compose";
import { setOwnUndo } from "@/client/lib/undo-toast";
import {
  joinedWrappedAddress,
  pastedAddress,
} from "@/client/lib/pasted-address";
import { MenuGroupHeader } from "@/client/components/composer-add-menu";
import { SkillMentionByName } from "@/client/components/skill-mention";
import {
  type ComposerSkill,
  SkillMenuRow,
} from "@/client/components/skill-menu-row";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { useComposerMenuPlacement } from "@/client/hooks/use-composer-menu-placement";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import {
  type AppMention as AppMentionRef,
  type ProjectMention as ProjectMentionRef,
} from "@/client/lib/app-mention";
import {
  type ComposerCommand,
  matchComposerCommands,
} from "@/client/lib/app-commands";
import { matchComposerActions } from "@/client/lib/composer-action-search";
import { matchSkills, type SkillMatch } from "@/client/lib/skill-search";
import { pathToQuote } from "@/client/lib/path-text";
import { cn, commandKeyHeld, isMacOS } from "@/client/lib/utils";
import { baseKeymap, splitBlock } from "prosemirror-commands";
import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import {
  foldsIntoToken,
  renderPastedAsText,
} from "@instrument-org/shared/pasted-text";
import { MenuScrollArea } from "@/client/components/ui/menu-scroll-area";
import { PastedTextChip } from "@/client/components/pasted-text-chip";
import {
  closeHistory,
  history,
  redo,
  undo,
  undoDepth,
} from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { type Node as ProseMirrorNode, Slice } from "prosemirror-model";
import {
  EditorState,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
// ProseMirror emits DOM hacks its own stylesheet neutralizes: a trailing <br>
// after a text block ending in an inline leaf, and separator <img>s around
// them. Without this the <br> is a real line break, so the caret after a skill
// token rendered on the next line.
import "prosemirror-view/style/prosemirror.css";
import { EditorView } from "prosemirror-view";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  aheadPlugin,
  applyAroundAhead,
  dropAhead,
  keepAhead,
  pastAhead,
  takeBackOver,
  takeOutAhead,
  writeAhead,
  writeOver,
} from "./prompt-editor-ahead";
import { dictationKey, dictationPlugin } from "./prompt-editor-dictation";
import {
  restingCaretKey,
  restingCaretPlugin,
  typedSelection,
} from "./prompt-editor-resting-caret";
import {
  WRITE_IN_MS,
  writeInKey,
  writeInPlugin,
} from "./prompt-editor-write-in";
import {
  linkAtCaret,
  linkAtPos,
  linkRect,
  linkSelectionToPasted,
  type PromptLink,
  promptLinksKey,
  promptLinksPlugin,
  removeLink,
  setLinkHref,
  withCopiedLinks,
} from "./prompt-editor-links";
import {
  continueList,
  indentListItem,
  promptListsPlugin,
  removeListMarker,
} from "./prompt-editor-lists";
import {
  deleteToLineStart,
  lineKeysPlugin,
  moveByLine,
  moveToLineStart,
} from "./prompt-editor-line-keys";
import { selectedTokensPlugin } from "./prompt-editor-selected-tokens";
import {
  dispatchPaste,
  pastedPathsPlugin,
  pathsPlugin,
} from "./prompt-editor-paths";
import {
  addressOfNode,
  appOfNode,
  appendDictated,
  appendQuote,
  deleteQuoteBackward,
  deleteTokenBackward,
  deleteTokenForward,
  pastedBytesOf,
  pastedNode,
  pastedOfNode,
  promptDocFromCode,
  promptDocFromPastedText,
  promptDocFromText,
  promptDocFromWords,
  promptSchema,
  projectOfNode,
  promptTextFromDoc,
  quoteOfNode,
  removeQuote,
} from "./prompt-editor-model";
import {
  closeSlashMenu,
  hoverSlashMenu,
  moveSlashMenu,
  slashMenuOf,
  slashMenuPlugin,
  type SlashMenuState,
} from "./slash-menu";
import { PromptLinkBar } from "./prompt-link-bar";
import { addressToken } from "./prompt-editor-address-token";
import { withAddresses, withAddressesApart } from "./prompt-editor-addresses";
import { chipPunctuationPlugin } from "./prompt-editor-chip-punctuation";
import { isInCode, promptCodePlugin } from "./prompt-editor-code";
import { PromptQuote } from "./prompt-quote";

// `baseKeymap` deliberately leaves history out, so undo/redo only work once the
// keys are bound alongside the history plugin.
// `data-placeholder-at` says where the placeholder shows (`placeholderAt`), and
// the stylesheet only puts it there.
const editorAttributes =
  (placeholder?: string, prefilled?: readonly string[]) =>
  (state: EditorState) => ({
    "aria-label": placeholder ?? "Prompt",
    "aria-multiline": "true",
    class:
      "prompt-editor min-h-12 flex-1 whitespace-pre-wrap short:min-h-6 break-words text-[14px] leading-6 outline-none",
    ...(placeholder && placeholderAttributes(placeholder, state, prefilled)),
    role: "textbox",
  });

function placeholderAttributes(
  placeholder: string,
  state: EditorState,
  prefilled: readonly string[] | undefined,
): Record<string, string> {
  const at = placeholderAt(state, prefilled);
  return at === undefined
    ? {}
    : {
        "data-placeholder-at": at,
        style: `--prompt-placeholder: ${JSON.stringify(placeholder)}`,
      };
}

/**
 * Where the box shows its placeholder: over an empty line, or after the chips
 * the app itself put in the box (`prefilled`), while they are all it has. A
 * chip the person put in is them writing, so nothing shows after it. Nowhere
 * while someone dictates, whose words show in its place.
 */
function placeholderAt(
  state: EditorState,
  prefilled: readonly string[] | undefined,
): "after-chips" | "start" | undefined {
  if (dictationKey.getState(state)?.dictating) {
    return undefined;
  }
  // One empty paragraph.
  if (state.doc.content.size <= 2) {
    return "start";
  }
  return holdsOnlyTokens(state.doc) &&
    prefilled?.includes(writtenText(state.doc).trim())
    ? "after-chips"
    : undefined;
}

/** Whether a paste puts in all the box holds: nothing but the selection is in it. */
function fillsBox({ doc, selection }: EditorState): boolean {
  return (
    doc.textBetween(0, selection.from, "\n", "\uFFFC").trim() === "" &&
    doc.textBetween(selection.to, doc.content.size, "\n", "\uFFFC").trim() ===
      ""
  );
}

/** Whether a prompt is one line of chips and nothing typed beside them. */
function holdsOnlyTokens(doc: ProseMirrorNode): boolean {
  const line = doc.firstChild;
  if (doc.childCount !== 1 || line === null) {
    return false;
  }
  let tokens = 0;
  let typed = false;
  line.forEach((node) => {
    // An address or a paste is words written out, though it is shown as a
    // token.
    if (pastedOfNode(node) !== undefined) {
      typed = true;
    } else if (node.isText || addressOfNode(node) !== undefined) {
      typed ||= (node.text ?? addressOfNode(node) ?? "").trim() !== "";
    } else if (node.type.spec.atom) {
      tokens += 1;
    }
  });
  return tokens > 0 && !typed;
}

/** The height of `scroll-fade-y`'s fade, in layout px. */
const FADE_PX = 24;

// One for every editor: a plugin keeps no state of its own, and `setValue`
// finds it to take it out and put it back.
const undoHistory = history();

/** The same state with nothing to undo or redo. */
const withoutHistory = (state: EditorState) =>
  state
    .reconfigure({
      plugins: state.plugins.filter((plugin) => plugin !== undoHistory),
    })
    .reconfigure({ plugins: state.plugins });

/**
 * Words coming into the box whole, each address and path in them that reads
 * as a token made one (`prompt-editor-addresses.ts`).
 */
const withTokens = (doc: ProseMirrorNode, options?: { paths?: boolean }) =>
  withAddresses(doc, window.electron.process.platform, options);

/** The document as the text it is kept and sent as, each token in it reading back as itself. */
const writtenText = (doc: ProseMirrorNode) =>
  promptTextFromDoc(withAddressesApart(doc, window.electron.process.platform));

const editorPlugins = () => [
  aheadPlugin(),
  slashMenuPlugin(),
  dictationPlugin(),
  restingCaretPlugin(),
  writeInPlugin(),
  pathsPlugin(window.electron.process.platform),
  pastedPathsPlugin(),
  promptLinksPlugin(),
  chipPunctuationPlugin(),
  promptListsPlugin(),
  promptCodePlugin(),
  selectedTokensPlugin(),
  lineKeysPlugin(),
  undoHistory,
  // A list item's own keys, ahead of the general ones below, each giving way
  // off a list item: Shift-Enter carries the marker on, Backspace just past
  // a marker takes it out, and Tab moves the item in or out.
  keymap({
    Backspace: removeListMarker,
    "Shift-Enter": continueList,
    "Shift-Tab": indentListItem(-1),
    Tab: indentListItem(1),
  }),
  keymap({
    ArrowDown: moveByLine("down"),
    ArrowUp: moveByLine("up"),
    Backspace: deleteQuoteBackward,
    Home: moveToLineStart({ extend: false }),
    "Shift-Home": moveToLineStart({ extend: true }),
    // The Mac's own keys for a line, whose Command is the Windows key
    // elsewhere.
    ...(isMacOS() && {
      "Ctrl-a": moveToLineStart({ extend: false }),
      "Meta-ArrowLeft": moveToLineStart({ extend: false }),
      "Meta-Backspace": deleteToLineStart,
      "Shift-Meta-ArrowLeft": moveToLineStart({ extend: true }),
    }),
  }),
  keymap({
    Backspace: deleteTokenBackward,
    Delete: deleteTokenForward,
    "Mod-y": pastAhead(redo),
    "Mod-z": pastAhead(undo),
    // A line in this document is a paragraph -- `promptTextFromDoc` joins them
    // with newlines -- so splitting the block is the soft break. `baseKeymap`
    // binds nothing to Shift-Enter, and the line break the browser would insert
    // on its own has no home in a schema without a hard-break node, so without
    // this the key does nothing at all.
    "Shift-Enter": splitBlock,
    "Shift-Mod-z": pastAhead(redo),
  }),
  keymap(baseKeymap),
];

/**
 * The way in from outside. ProseMirror owns the document, so a writer that is
 * not the user reaches it through this rather than by handing the component a
 * new `value` and hoping the two agree on which of them wrote it last.
 *
 * Every method that edits the document reports through `onChange`, so anything
 * mirroring the text stays accurate without a round trip back through props.
 */
export interface PromptEditorRef {
  /** Put dictated words at the end, after a space on the last line. */
  appendDictation: (text: string) => void;
  /** Empties the box as an edit, which undo takes back. */
  clear: () => void;
  /**
   * Writes `rest` in after the caret and selects it, the way an address
   * field finishes an address: the next letter typed replaces it and
   * Backspace takes it away. Only with the caret at the end of the words and
   * nothing selected, and answers whether it wrote.
   */
  completeAhead: (rest: string) => boolean;
  /** Lights the box once, for words in it that were asked for again. */
  flash: () => void;
  focus: () => void;
  getValue: () => string;
  /**
   * Replaces what is written with words handed over for the person to send,
   * as one edit undo takes back, or none where the box has those words
   * already. The words write in, and the box is lit once.
   */
  handOver: (text: string) => void;
  /** Whether the selection ends at the end of the words, where Down has no line or letter left to move to. */
  isCaretAtEnd: () => boolean;
  /** Keeps what `completeAhead` or `writeOver` wrote in as the person's own words, an edit undo takes back. */
  keepWritten: () => void;
  /** Puts back the words `writeOver` wrote over, as they were. */
  takeBackOver: () => void;
  /**
   * Shows `text` in place of the words with the caret after it, the way an
   * address field shows the row the arrows are on. History never records
   * it; the next edit or caret move keeps it, and `takeBackOver` undoes it.
   */
  writeOver: (text: string) => void;
  /** Whether the words are drawn on one line: no line break, and no wrap at the box's width. */
  isOneLine: () => boolean;
  /** Adds words as a quote after what is written, with the caret under it. */
  appendQuote: (words: string) => void;
  /** Insert at the caret, spaced off from whatever it lands between. */
  insertText: (text: string) => void;
  moveCaretToEnd: () => void;
  /** The UTF-8 bytes the words carry as paste tokens, all of them together. */
  pastedBytes: () => number;
  /** Replaces what is written as an edit, which undo takes back. */
  replace: (text: string) => void;
  /** Shows words longer than the box from the first of them, under any quote over them. */
  scrollToStart: () => void;
  /**
   * Replace the whole document with words loaded from elsewhere (a draft, a
   * reply, another window): undo starts again from them.
   */
  setValue: (text: string) => void;
}

// What a slash offers, in the order it offers it: the app's own commands
// first (for a slash after other words, only those answering `anywhere`), then
// the skills that can be run. An @ offers what a message can be about: the
// projects, then the apps. What the plus button offers stays there, since
// each of its rows opens something to click in.
type MenuEntry =
  | { command: ComposerCommand; name: string; type: "command" }
  | { app: ComposerApp; labelRanges: null | number[]; type: "app" }
  | { labelRanges: null | number[]; project: ComposerProject; type: "project" }
  | { match: SkillMatch<ComposerSkill>; type: "skill" };

// A token in the document (a skill, an app or a project), paired with the
// element ProseMirror gave its node view so React can render the token into it.
interface TokenChip {
  id: number;
  target: HTMLElement;
  token:
    | { app: AppMentionRef; type: "app" }
    | { project: ProjectMentionRef; type: "project" }
    | { name: string; type: "skill" }
    | { insert: () => void; text: string; type: "pasted" }
    | { remove: () => void; type: "quote"; words: string };
}

// Generous rather than tight: the list scrolls, so a long query that still
// matches broadly should let the user keep looking instead of silently cutting
// off the one they wanted.
const SKILL_MENU_LIMIT = 50;

// Each group of the menu under its own heading.
const GROUP_LABELS: Record<MenuEntry["type"], string> = {
  app: "Apps",
  command: "Commands",
  project: "Projects",
  skill: "Skills",
};

const menuEntries = (
  {
    apps,
    commands,
    projects,
    skills,
  }: {
    apps: ComposerApp[];
    commands: ComposerCommand[];
    projects: ComposerProject[];
    skills: ComposerSkill[];
  },
  {
    atStart,
    query,
    trigger,
  }: { atStart: boolean; query: string; trigger: "/" | "@" },
): MenuEntry[] =>
  trigger === "@"
    ? [
        // Matched by name the way an action is by its label: a project or an
        // app is named rather than searched, and the lists read alike under
        // the caret.
        ...matchComposerActions(
          projects.map((project) => ({ label: project.name, project })),
          query,
        ).map((match) => ({
          labelRanges: match.labelRanges,
          project: match.action.project,
          type: "project" as const,
        })),
        ...matchComposerActions(
          apps.map((app) => ({ app, label: app.name })),
          query,
        ).map((match) => ({
          app: match.action.app,
          labelRanges: match.labelRanges,
          type: "app" as const,
        })),
      ]
    : [
        ...matchComposerCommands(commands, { atStart, query }).map((match) => ({
          ...match,
          type: "command" as const,
        })),
        ...matchSkills(skills, query, {
          limit: SKILL_MENU_LIMIT,
          scope: "name",
        }).map((match) => ({
          match,
          type: "skill" as const,
        })),
      ];

// Chooses an entry against the range the slash or @ opened. A skill, an app or
// a project becomes a token in the document; a command leaves nothing behind,
// because the slash was the way in rather than something the prompt was meant
// to keep.
const applyMenuEntry = (
  view: EditorView,
  range: { from: number; to: number },
  entry: MenuEntry,
  onNameProject: (project: ComposerProject) => void,
) => {
  if (entry.type === "command") {
    view.dispatch(view.state.tr.delete(range.from, range.to));
    view.focus();
    entry.command.onSelect();
    return;
  }
  const node =
    entry.type === "app"
      ? promptSchema.nodes.app.create({
          name: entry.app.name,
          slug: entry.app.slug,
        })
      : entry.type === "project"
        ? promptSchema.nodes.project.create({
            id: entry.project.id,
            name: entry.project.name,
          })
        : promptSchema.nodes.skill.create({ name: entry.match.skill.id });
  const transaction = view.state.tr.replaceRangeWith(
    range.from,
    range.to,
    node,
  );
  transaction.insertText(" ", range.from + node.nodeSize);
  view.dispatch(transaction);
  view.focus();
  if (entry.type === "project") {
    onNameProject(entry.project);
  }
};

// The element a chip in the words is drawn into. A box of its own rather than
// inline: with the caret just past an inline uneditable span, Chrome draws it
// at the end of the span's last word, inside the chip, though the selection
// is after it. No wider than the line, so the chip's own `max-w-full` has a
// width to cut its label at: a link whose site name is long ends in an ellipsis
// rather than scrolling the box sideways.
//
// Its own line is as tall as its font, as the caret beside words is, since
// the caret beside a chip alone is as tall as the chip's box. And nothing in
// it can be selected: a caret the browser put among its letters is one the
// editor has no place for, where typing does nothing.
const tokenTarget = () => {
  const target = document.createElement("span");
  target.contentEditable = "false";
  target.className = "inline-block max-w-full leading-[normal] select-none";
  return target;
};

/** Whether a press in a chip is for something in it that does something: a link, a menu. The rest are the box's, to put its caret by the chip. */
const isForChipControl = (event: Event) =>
  event.target instanceof Element &&
  event.target.closest('a, button, [role="button"]') !== null;

/** Scrolls the caret's line out from under the fade at the box's edges (`scroll-padding`), before the editor brings it into view at all. */
function keepClearOfFade(view: EditorView, scroller: HTMLElement) {
  const box = scroller.getBoundingClientRect();
  const fade = Math.min(FADE_PX, box.height / 4);
  const caret = view.coordsAtPos(view.state.selection.head, 1);
  const above = box.top + fade - caret.top;
  const below = caret.bottom - (box.bottom - fade);
  if (above > 0) {
    scroller.scrollTop -= above;
  } else if (below > 0) {
    scroller.scrollTop += below;
  }
}

const preventDefault = (event: Event) => {
  event.preventDefault();
};

export function PromptEditor({
  apps,
  autoFocus,
  bounds,
  commands = [],
  defaultValue,
  dictating = false,
  dictatingWords,
  disabled,
  onChange,
  onCommandEnter,
  onShiftCommandEnter,
  onEscape,
  onMenuOpenChange,
  onNameProject,
  onPaste,
  onShowQuote,
  onUpFromEmpty,
  onSubmit,
  opensAddresses = false,
  placeholder,
  prefilled,
  projects = [],
  ref,
  skills,
}: {
  /** The apps an @ can name, each becoming a chip in the words. */
  apps: ComposerApp[];
  autoFocus: boolean;
  /** The composer box a typed slash opens its menu against. */
  bounds: HTMLElement | null;
  /** What the app does when a slash names it. */
  commands?: ComposerCommand[];
  /** Read once, when the document is built. Later changes are ignored. */
  defaultValue: string;
  /**
   * Someone is dictating into the box: a mark at the end of the words
   * shows where theirs will land. The box stays editable meanwhile.
   */
  dictating?: boolean;
  /**
   * The words being heard, shown after the mark where they will land, the
   * stretch still being heard fainter. Left out where they show elsewhere.
   */
  dictatingWords?: { interim: string; settled: string };
  disabled: boolean;
  onChange: (value: string) => void;
  onPaste: (event: ClipboardEvent) => boolean;
  /**
   * What the command key with Enter does in place of sending, given only
   * while it should: a chat gives it with nothing in the box, to send the
   * first of its suggested next messages.
   */
  onCommandEnter?: () => void;
  /**
   * What Shift with the command key and Enter does in place of sending,
   * given only while it should: a chat gives it while its agent works, to
   * send the message once the agent is done.
   */
  onShiftCommandEnter?: () => void;
  /** Escape in the box, when no menu of its own takes it. */
  onEscape?: () => void;
  /** The slash or @ menu coming up or going away, for a surface whose own keys would reach the box ahead of it. */
  onMenuOpenChange?: (open: boolean) => void;
  /** A project picked from the @ menu, once its chip is in the words. */
  onNameProject?: (project: ComposerProject) => void;
  /** Shows where a quote's words are, when its card is pressed. */
  onShowQuote?: (words: string) => void;
  onSubmit: () => void;
  /** Up in the box while it is empty, when no menu of its own takes it. */
  onUpFromEmpty?: () => void;
  /** Return can open an address or a path the box holds, as a new tab's box does. */
  opensAddresses?: boolean;
  placeholder?: string;
  /**
   * What the app may itself put in the box before the person writes, any one
   * of these: chips alone here leave the placeholder showing after them.
   */
  prefilled?: readonly string[];
  /** The projects an @ can name, each becoming a chip in the words. */
  projects?: ComposerProject[];
  ref?: React.Ref<PromptEditorRef>;
  skills: ComposerSkill[];
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>(null);
  const writeInEndRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Words just handed over are shown from the first of them, so nothing
  // brings the caret after them into view until they have written in.
  const isShownFromStartRef = useRef(false);
  // The view below is built once, so its callbacks read the props as they
  // stand through these rather than as the build captured them.
  const currentSkills = useEffectEvent(() => skills);
  const isAddressBox = useEffectEvent(() => opensAddresses);
  const currentEntries = useEffectEvent(
    (range: { atStart: boolean; query: string; trigger: "/" | "@" }) =>
      menuEntries({ apps, commands, projects, skills }, range),
  );
  const onNameProjectEvent = useEffectEvent((project: ComposerProject) => {
    onNameProject?.(project);
  });
  const onChangeEvent = useEffectEvent(onChange);
  const onPasteEvent = useEffectEvent(onPaste);
  // Words put in at the caret the way a paste puts them: a skill's markup
  // becomes its chip, unless they go in as text, and the step undoes as one
  // paste.
  const pasteInto = (
    view: EditorView,
    text: string,
    known: ComposerSkill[],
    { asText = false }: { asText?: boolean } = {},
  ) => {
    if (asText || isInCode(view.state)) {
      view.dispatch(
        view.state.tr
          .replaceSelection(Slice.maxOpen(promptDocFromCode(text).content))
          .scrollIntoView()
          .setMeta("paste", true)
          .setMeta("uiEvent", "paste"),
      );
      return;
    }
    // A path waiting on the disk's answer stays words until it comes.
    const slice = Slice.maxOpen(
      withTokens(promptDocFromPastedText(text, known), {
        paths: !pathToQuote(text, window.electron.process.platform),
      }).content,
    );
    dispatchPaste(
      view,
      view.state.tr
        .replaceSelection(slice)
        .scrollIntoView()
        .setMeta("paste", true)
        .setMeta("uiEvent", "paste"),
      text,
    );
  };
  const onSubmitEvent = useEffectEvent(onSubmit);
  const hasOnEscape = useEffectEvent(() => onEscape !== undefined);
  const onEscapeEvent = useEffectEvent(() => onEscape?.());
  const hasOnUpFromEmpty = useEffectEvent(() => onUpFromEmpty !== undefined);
  const onUpFromEmptyEvent = useEffectEvent(() => onUpFromEmpty?.());
  const onShiftCommandEnterEvent = useEffectEvent(() => {
    if (!onShiftCommandEnter) {
      return false;
    }
    onShiftCommandEnter();
    return true;
  });
  const onCommandEnterEvent = useEffectEvent(() => {
    if (!onCommandEnter) {
      return false;
    }
    onCommandEnter();
    return true;
  });
  // The slash menu as the editor's state last had it, for drawing. The state
  // itself is the plugin's (`slash-menu.ts`); the view's handlers read it
  // there.
  const [{ index: selectedIndex, menu, scroll }, setSlashMenu] =
    useState<SlashMenuState>({ index: 0, menu: null, scroll: false });
  const [chips, setChips] = useState<TokenChip[]>([]);
  // The link the caret is in while the box has focus, which the link bar acts
  // on. Kept by value, so a keystroke elsewhere in the line draws nothing new.
  const [activeLink, setActiveLink] = useState<PromptLink | null>(null);
  const showLink = (link: PromptLink | null | undefined) => {
    setActiveLink((current) =>
      sameLink(current, link ?? null) ? current : (link ?? null),
    );
  };
  const linkBarRef = useRef<HTMLDivElement>(null);
  // Whether the box has a link in it, which is when the opener below is
  // mounted: it reaches the window and the app's queries, which a box with no
  // link to open has no need of.
  const [hasLinks, setHasLinks] = useState(false);
  const openerRef = useRef<OpenLink>(null);
  const openLink: OpenLink = (href, newTab) => {
    openerRef.current?.(href, newTab);
  };
  const chipIdRef = useRef(0);
  const initialPropsRef = useRef({ autoFocus, placeholder, prefilled });
  // Kept current rather than captured, because the view below is not built only
  // once: a hidden `<Activity>` runs every effect's cleanup, so the task page
  // showing its file list destroys this editor and builds it again on the way
  // back. It has to come back as the draft stands, which is what the mirrored
  // prop carries -- an "add to chat" while the composer was off screen included.
  // Declared above the effect that builds the view so it is already current
  // when that one runs, on a remount as much as on the first mount.
  const defaultValueRef = useRef(defaultValue);
  useLayoutEffect(() => {
    defaultValueRef.current = defaultValue;
  });
  const entries = menu
    ? menuEntries({ apps, commands, projects, skills }, menu)
    : [];
  // The names more than one source ships a skill under, the only rows that
  // say where theirs came from.
  const sharedSkillNames = new Set(
    skills
      .map((skill) => skill.name)
      .filter((name, index, names) => names.indexOf(name) !== index),
  );
  // An @ with words after it says when nothing answers them, so a name that
  // is not there reads as missing rather than as a menu that failed to open.
  const isUnanswered =
    menu !== null &&
    entries.length === 0 &&
    menu.trigger === "@" &&
    menu.query !== "";
  const menuOpen = menu !== null && (entries.length > 0 || isUnanswered);
  const { alignOffset, side, sideOffset, width } = useComposerMenuPlacement({
    anchorRef: columnRef,
    bounds,
    open: menuOpen,
  });
  const onMenuOpenChangeEvent = useEffectEvent((open: boolean) => {
    onMenuOpenChange?.(open);
  });
  useEffect(() => {
    onMenuOpenChangeEvent(menuOpen);
  }, [menuOpen]);

  const selectEntry = (entry: MenuEntry) => {
    const view = viewRef.current;
    const activeMenu = view && slashMenuOf(view.state).menu;
    if (view && activeMenu) {
      applyMenuEntry(view, activeMenu, entry, (project) => {
        onNameProject?.(project);
      });
    }
  };
  const dispatchToMenu = (transaction: (state: EditorState) => Transaction) => {
    const view = viewRef.current;
    if (view) {
      view.dispatch(transaction(view.state));
    }
  };

  useLayoutEffect(() => {
    const mount = mountRef.current;
    if (!mount) {
      return;
    }

    const initialProps = initialPropsRef.current;
    const doc = withTokens(promptDocFromText(defaultValueRef.current));
    const view = new EditorView(mount, {
      attributes: editorAttributes(
        initialProps.placeholder,
        initialProps.prefilled,
      ),
      clipboardTextParser: (text) =>
        Slice.maxOpen(
          withTokens(promptDocFromPastedText(text, currentSkills())).content,
        ),
      // Copied words leave as they read: dictated ones without their mark,
      // and a paste's token as the words it stands for.
      clipboardTextSerializer: (slice) =>
        stripDictatedMarks(
          renderPastedAsText(
            writtenText(promptSchema.nodes.doc.create(null, slice.content)),
          ),
        ),
      dispatchTransaction: (transaction) => {
        const nextState = applyAroundAhead(view.state, transaction);
        view.updateState(nextState);
        // Only an edit is a change worth reporting. Focus and caret movement
        // dispatch transactions too, and announcing the document on those means
        // the empty view a page load starts with reports itself as the draft --
        // overwriting the stored one before it has finished loading in.
        if (transaction.docChanged) {
          onChangeEvent(writtenText(nextState.doc));
        }
        setSlashMenu(slashMenuOf(nextState));
        // The bar comes up only for a caret moved into a link, by a click or
        // an arrow key; a paste or typing that leaves it in one does not.
        if (transaction.docChanged) {
          showLink(null);
        } else if (transaction.selectionSet) {
          showLink(view.hasFocus() ? linkAtCaret(nextState) : null);
        }
        setHasLinks(hasLinksIn(nextState));
      },
      handleDOMEvents: {
        blur: (blurred, event) => {
          blurred.dispatch(closeSlashMenu(blurred.state));
          // Into the link bar's own address field, the bar stays up.
          const to = event.relatedTarget;
          if (!(to instanceof Node && linkBarRef.current?.contains(to))) {
            showLink(null);
          }
          return false;
        },
        paste: (_view, event) => onPasteEvent(event),
      },
      handleKeyDown: (_view, event) => {
        // Paste as text: the clipboard's words go in as they are, never
        // through the paste handlers, which make tokens of a long paste, an
        // address, a path or a skill's name, or an attachment.
        if (
          commandKeyHeld(event) &&
          event.shiftKey &&
          !event.altKey &&
          event.key.toLowerCase() === "v"
        ) {
          event.preventDefault();
          void navigator.clipboard
            .readText()
            .then((text) => {
              if (text) {
                pasteInto(
                  view,
                  text.replaceAll(/\r\n?/g, "\n"),
                  currentSkills(),
                  { asText: true },
                );
              }
            })
            .catch(() => undefined);
          return true;
        }
        const { index, menu: activeMenu } = slashMenuOf(view.state);
        if (activeMenu && !event.isComposing) {
          const entriesNow = currentEntries(activeMenu);
          if (
            entriesNow.length > 0 &&
            (event.key === "ArrowDown" || event.key === "ArrowUp")
          ) {
            event.preventDefault();
            view.dispatch(
              moveSlashMenu(
                view.state,
                event.key === "ArrowDown" ? 1 : -1,
                entriesNow.length,
              ),
            );
            return true;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            view.dispatch(closeSlashMenu(view.state));
            return true;
          }
          if (event.key === "Enter" && entriesNow.length > 0) {
            event.preventDefault();
            const entry = entriesNow[index];
            if (entry) {
              applyMenuEntry(view, activeMenu, entry, onNameProjectEvent);
            }
            return true;
          }
        }
        if (event.key === "Escape" && !event.isComposing && hasOnEscape()) {
          event.preventDefault();
          event.stopPropagation();
          onEscapeEvent();
          return true;
        }
        if (
          event.key === "ArrowUp" &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          // One empty paragraph: no words, and no chip either.
          view.state.doc.content.size <= 2 &&
          hasOnUpFromEmpty()
        ) {
          event.preventDefault();
          onUpFromEmptyEvent();
          return true;
        }
        if (
          event.key === "Enter" &&
          event.shiftKey &&
          commandKeyHeld(event) &&
          !event.isComposing &&
          onShiftCommandEnterEvent()
        ) {
          event.preventDefault();
          return true;
        }
        if (
          event.key === "Enter" &&
          (!event.shiftKey || commandKeyHeld(event)) &&
          !event.isComposing
        ) {
          event.preventDefault();
          if (
            !(commandKeyHeld(event) && !event.shiftKey && onCommandEnterEvent())
          ) {
            onSubmitEvent();
          }
          return true;
        }
        return false;
      },
      // A token is uneditable, so a click on it moves no caret by itself:
      // the caret goes to the token's side nearer the click.
      handleClickOn: (clicked, _pos, node, nodePos, event, direct) => {
        if (
          !direct ||
          !node.isInline ||
          !node.isAtom ||
          commandKeyHeld(event)
        ) {
          return false;
        }
        const dom = clicked.nodeDOM(nodePos);
        if (!(dom instanceof Element)) {
          return false;
        }
        const rect = dom.getBoundingClientRect();
        const caret =
          event.clientX < rect.left + rect.width / 2
            ? nodePos
            : nodePos + node.nodeSize;
        clicked.dispatch(
          clicked.state.tr.setSelection(
            TextSelection.create(clicked.state.doc, caret),
          ),
        );
        clicked.focus();
        return true;
      },
      // As on a word: the whole token, for a letter typed to replace.
      handleDoubleClickOn: (clicked, _pos, node, nodePos, _event, direct) => {
        if (!direct || !node.isInline || !node.isAtom) {
          return false;
        }
        clicked.dispatch(
          clicked.state.tr.setSelection(
            TextSelection.create(
              clicked.state.doc,
              nodePos,
              nodePos + node.nodeSize,
            ),
          ),
        );
        clicked.focus();
        return true;
      },
      handleClick: (clicked, pos, event) => {
        const link = commandKeyHeld(event) && linkAtPos(clicked.state, pos);
        if (!link) {
          return false;
        }
        event.preventDefault();
        openLink(link.href, true);
        return true;
      },
      handleScrollToSelection: (scrolled) => {
        keepClearOfFade(scrolled, mount);
        return false;
      },
      handlePaste: (editorView, event) => {
        // What is pasted goes in place of letters written in ahead, never
        // over them, so it links nothing and its undo leaves nothing behind.
        const dropped = dropAhead(editorView.state);
        if (dropped) {
          editorView.dispatch(dropped);
        }
        const clipboardData = event.clipboardData;
        const copied =
          clipboardData?.getData("text/plain") ||
          clipboardData?.getData("Text");
        if (!copied) {
          return false;
        }
        // Among code the words are more of it, as they are, unless they are
        // long enough to fold.
        if (isInCode(editorView.state) && !foldsIntoToken(copied)) {
          pasteInto(
            editorView,
            copied.replaceAll(/\r\n?/g, "\n"),
            currentSkills(),
          );
          return true;
        }
        // An address a terminal wrapped onto several lines pastes whole. A
        // box that opens addresses, filled by the paste, also takes off what
        // the copy carried around one (`pastedAddress`).
        const joined =
          isAddressBox() && fillsBox(editorView.state)
            ? pastedAddress(copied)
            : joinedWrappedAddress(copied);
        const text = joined ?? copied;
        // An address pasted over selected words links them.
        const linked = linkSelectionToPasted(editorView.state, text);
        if (linked) {
          editorView.dispatch(linked.setMeta("paste", true));
          return true;
        }
        // A long paste folds into one token where the caret is.
        if (foldsIntoToken(text)) {
          editorView.dispatch(
            editorView.state.tr
              .replaceSelectionWith(pastedNode(text), false)
              .scrollIntoView()
              .setMeta("paste", true)
              .setMeta("uiEvent", "paste"),
          );
          return true;
        }
        // Words copied from a page or a document keep the links they had.
        const html = joined ? "" : clipboardData?.getData("text/html");
        pasteInto(
          editorView,
          html ? withCopiedLinks(text, html) : text,
          currentSkills(),
        );
        return true;
      },
      // A token in the draft is the same token the sent message will show, so
      // the chip is the transcript's component rendered through a portal rather
      // than a second lookalike built out of the schema's `toDOM`. ProseMirror
      // owns the element; React owns everything inside it.
      nodeViews: {
        // Drawn here rather than by React: an address is the box's own token,
        // with no chip in the transcript to share.
        address: (node) => {
          const target = tokenTarget();
          target.append(
            addressToken(
              addressOfNode(node) ?? "",
              window.electron.process.platform,
            ),
          );
          return { dom: target, ignoreMutation: () => true };
        },
        app: (node) => {
          const app = appOfNode(node);
          const target = tokenTarget();
          target.dataset.app = app?.slug;
          const id = (chipIdRef.current += 1);
          if (app) {
            setChips((current) => [
              ...current,
              { id, target, token: { app, type: "app" } },
            ]);
          }
          return {
            destroy: () => {
              setChips((current) => current.filter((chip) => chip.id !== id));
            },
            dom: target,
            ignoreMutation: () => true,
            stopEvent: isForChipControl,
          };
        },
        project: (node) => {
          const project = projectOfNode(node);
          const target = tokenTarget();
          target.dataset.project = project?.id;
          const id = (chipIdRef.current += 1);
          if (project) {
            setChips((current) => [
              ...current,
              { id, target, token: { project, type: "project" } },
            ]);
          }
          return {
            destroy: () => {
              setChips((current) => current.filter((chip) => chip.id !== id));
            },
            dom: target,
            ignoreMutation: () => true,
            stopEvent: isForChipControl,
          };
        },
        pasted: (node, editorView, getPos) => {
          const text = pastedOfNode(node) ?? "";
          const target = tokenTarget();
          target.dataset.pasted = "";
          const id = (chipIdRef.current += 1);
          // Insert puts the words in the token's place as a paste of them
          // would, with the caret after them; undo folds them back.
          const insert = () => {
            const pos = getPos();
            if (pos === undefined) {
              return;
            }
            const slice = Slice.maxOpen(
              withTokens(promptDocFromPastedText(text, currentSkills()))
                .content,
            );
            const tr = editorView.state.tr.replace(
              pos,
              pos + node.nodeSize,
              slice,
            );
            const end = tr.mapping.map(pos + node.nodeSize);
            editorView.dispatch(
              tr
                .setSelection(TextSelection.near(tr.doc.resolve(end), -1))
                .scrollIntoView(),
            );
            editorView.focus();
          };
          setChips((current) => [
            ...current,
            { id, target, token: { insert, text, type: "pasted" } },
          ]);
          return {
            destroy: () => {
              setChips((current) => current.filter((chip) => chip.id !== id));
            },
            dom: target,
            ignoreMutation: () => true,
            stopEvent: () => true,
          };
        },
        quote: (node, editorView, getPos) => {
          const target = document.createElement("div");
          target.contentEditable = "false";
          target.dataset.quote = "";
          const id = (chipIdRef.current += 1);
          const remove = () => {
            const pos = getPos();
            if (pos !== undefined) {
              const { state } = editorView;
              editorView.dispatch(
                closeHistory(
                  removeQuote(state, state.doc.resolve(pos).index(0)),
                ),
              );
            }
            editorView.focus();
          };
          setChips((current) => [
            ...current,
            {
              id,
              target,
              token: { remove, type: "quote", words: quoteOfNode(node) ?? "" },
            },
          ]);
          return {
            destroy: () => {
              setChips((current) => current.filter((chip) => chip.id !== id));
            },
            dom: target,
            ignoreMutation: () => true,
            stopEvent: () => true,
          };
        },
        skill: (node) => {
          const name = String(node.attrs.name);
          const target = tokenTarget();
          target.dataset.skill = name;
          const id = (chipIdRef.current += 1);
          setChips((current) => [
            ...current,
            { id, target, token: { name, type: "skill" } },
          ]);
          return {
            destroy: () => {
              setChips((current) => current.filter((chip) => chip.id !== id));
            },
            dom: target,
            // React's writes below `target` are not document edits.
            ignoreMutation: () => true,
            stopEvent: isForChipControl,
          };
        },
      },
      state: EditorState.create({
        doc,
        plugins: editorPlugins(),
        schema: promptSchema,
        // Behind the text rather than in front of it: this is a draft being
        // picked back up, so the caret belongs where typing would continue.
        selection: TextSelection.atEnd(doc),
      }),
    });
    viewRef.current = view;
    setOwnUndo(view.dom, () => undoDepth(view.state) > 0);
    const showRestingCaret = (shown: boolean) => {
      if (restingCaretKey.getState(view.state) !== shown) {
        view.dispatch(view.state.tr.setMeta(restingCaretKey, shown));
      }
    };
    const unsetComposer = setComposer(view.dom, {
      focus: () => {
        view.focus();
      },
      showRestingCaret,
      takeKeyboard: () => {
        showRestingCaret(false);
        if (!view.state.selection.empty) {
          view.dispatch(view.state.tr.setSelection(typedSelection(view.state)));
        }
        view.focus();
      },
    });
    setHasLinks(hasLinksIn(view.state));
    if (initialProps.autoFocus) {
      view.focus();
    }
    return () => {
      viewRef.current = null;
      unsetComposer();
      view.destroy();
    };
  }, []);

  // ProseMirror maps `editable: false` to `contentEditable="false"`, and the
  // browser blurs a contenteditable element the instant it stops being editable.
  // A native textarea keeps focus when it goes readonly; submitting disables this
  // editor for the in-flight window, so without re-asserting focus the composer
  // goes dead after every send. Remember whether the view held focus when it
  // locked and restore it once editing is allowed again.
  const refocusOnEditableRef = useRef(false);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const editable = !disabled;
    if (!editable) {
      refocusOnEditableRef.current = view.hasFocus();
    }
    view.setProps({ editable: () => editable });
    if (editable && refocusOnEditableRef.current) {
      refocusOnEditableRef.current = false;
      view.focus();
    }
  }, [disabled]);

  const settledWords = dictatingWords?.settled;
  const interimWords = dictatingWords?.interim;
  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    // Letters the box wrote in are not the person's, so a take starts from
    // the words without them.
    const own =
      dictating && !dictationKey.getState(view.state)?.dictating
        ? takeOutAhead(view.state)
        : undefined;
    if (own) {
      view.dispatch(own);
    }
    view.dispatch(
      view.state.tr.setMeta(dictationKey, {
        dictating,
        words: dictating
          ? { interim: interimWords ?? "", settled: settledWords ?? "" }
          : undefined,
      }),
    );
    // Follow the words being heard as they grow past what the box shows,
    // without moving the caret, until the person is editing elsewhere in it.
    if (dictating && !dictationKey.getState(view.state)?.touched) {
      view.dom
        .querySelector(".dictation-landing")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [dictating, settledWords, interimWords]);

  // A quote's card takes its height only once drawn, after the edit that added
  // it brought the caret into view, so the caret is brought back. Words
  // handed over stay at their first, under the card.
  const quoteCount = chips.filter(({ token }) => token.type === "quote").length;
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (isShownFromStartRef.current) {
      if (mountRef.current) {
        mountRef.current.scrollTop = 0;
      }
    } else if (view && quoteCount > 0) {
      view.dispatch(view.state.tr.scrollIntoView());
    }
  }, [quoteCount]);

  // Navigating between skills reuses this view, so the placeholder has to track
  // the prop rather than the value captured when the view was constructed.
  useEffect(() => {
    viewRef.current?.setProps({
      attributes: editorAttributes(placeholder, prefilled),
    });
  }, [placeholder, prefilled]);

  // Replace the content through a transaction rather than a fresh EditorState,
  // which would also start every plugin's state over.
  const replaceDocument = (text: string) => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const tr = view.state.tr.replaceWith(
      0,
      view.state.doc.content.size,
      withTokens(promptDocFromText(text)).content,
    );
    tr.setSelection(TextSelection.atEnd(tr.doc));
    view.dispatch(tr);
  };

  // What arrives from outside is a discrete thing -- a file path, a folder name
  // -- rather than a continuation of the word the caret sits in, so it is spaced
  // off from whatever it lands between. Only the view knows what that is, which
  // is why the padding is decided here rather than by the caller.
  const insertText = (text: string) => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const { $from, $to } = view.state.selection;
    const before = $from.nodeBefore;
    const after = $to.nodeAfter;
    const leading =
      before && !(before.isText && /\s$/.test(before.text ?? "")) ? " " : "";
    const trailing = after?.isText && /^\s/.test(after.text ?? "") ? "" : " ";
    // Parse the composer's serialized skill mentions so one handed in from
    // outside becomes a chip rather than its own markup.
    view.dispatch(
      view.state.tr.replaceSelection(
        Slice.maxOpen(
          withTokens(promptDocFromWords(leading + text + trailing)).content,
        ),
      ),
    );
  };

  // The ring is the box's, which is drawn around the editor by whatever
  // hosts it. Taken off and put back with a layout read between, so a box
  // still lit starts over.
  const flash = () => {
    const box = viewRef.current?.dom.closest<HTMLElement>(
      '[data-slot="composer-frame"]',
    );
    if (!box) {
      return;
    }
    box.removeAttribute("data-box-flash");
    box.getBoundingClientRect();
    box.setAttribute("data-box-flash", "");
    const done = (event: AnimationEvent) => {
      if (event.animationName === "box-flash") {
        box.removeAttribute("data-box-flash");
        box.removeEventListener("animationend", done);
      }
    };
    box.addEventListener("animationend", done);
  };

  // After the next paint, once a quote over the words is drawn and anything
  // that brought the caret into view has.
  const scrollToStart = () => {
    void afterNextPaint().then(() => {
      if (mountRef.current) {
        mountRef.current.scrollTop = 0;
      }
    });
  };

  const handOver = (text: string) => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    // Words the box already has write in with no edit, so undo has nothing
    // of theirs to take back.
    const tr =
      text === writtenText(view.state.doc)
        ? view.state.tr
        : closeHistory(view.state.tr).replaceWith(
            0,
            view.state.doc.content.size,
            withTokens(promptDocFromText(text)).content,
          );
    tr.setSelection(TextSelection.atEnd(tr.doc)).setMeta(writeInKey, "start");
    isShownFromStartRef.current = true;
    view.dispatch(tr);
    if (mountRef.current) {
      mountRef.current.scrollTop = 0;
    }
    flash();
    scrollToStart();
    clearTimeout(writeInEndRef.current);
    writeInEndRef.current = setTimeout(() => {
      isShownFromStartRef.current = false;
      const shown = viewRef.current;
      if (shown === view) {
        shown.dispatch(shown.state.tr.setMeta(writeInKey, "end"));
      }
    }, WRITE_IN_MS);
  };

  useImperativeHandle(ref, () => ({
    appendDictation: (text) => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      // Its own undo step, apart from typing that just came before it.
      const tr = closeHistory(appendDictated(view.state, text));
      // The words take the place of the ones shown as heard in the same
      // update, so the box never shows both.
      const shown = dictationKey.getState(view.state);
      tr.setMeta(dictationKey, { dictating: false, words: undefined });
      // Someone typing while the words were transcribed keeps their caret;
      // otherwise it goes after the words, ready to carry on from them.
      if (!view.hasFocus() || (shown?.dictating && !shown.touched)) {
        tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView();
      }
      view.dispatch(tr);
    },
    clear: () => {
      replaceDocument("");
    },
    completeAhead: (rest) => {
      const view = viewRef.current;
      if (!view || view.composing) {
        return false;
      }
      const { doc, selection } = view.state;
      const at = selection.to;
      if (!selection.empty || at !== TextSelection.atEnd(doc).to) {
        return false;
      }
      view.dispatch(writeAhead(view.state, rest));
      return true;
    },
    flash,
    focus: () => viewRef.current?.focus(),
    getValue: () => {
      const view = viewRef.current;
      return view ? writtenText(view.state.doc) : "";
    },
    handOver,
    appendQuote: (words) => {
      const view = viewRef.current;
      if (view) {
        view.dispatch(closeHistory(appendQuote(view.state, words)));
        view.focus();
      }
    },
    insertText,
    isCaretAtEnd: () => {
      const view = viewRef.current;
      return (
        view !== null &&
        view.state.selection.to === TextSelection.atEnd(view.state.doc).to
      );
    },
    keepWritten: () => {
      const view = viewRef.current;
      const kept = view && keepAhead(view.state);
      if (kept) {
        view.dispatch(kept);
      }
    },
    takeBackOver: () => {
      const view = viewRef.current;
      const taken = view && takeBackOver(view.state);
      if (taken) {
        view.dispatch(taken);
      }
    },
    writeOver: (text) => {
      const view = viewRef.current;
      if (view && !view.composing) {
        view.dispatch(writeOver(view.state, promptDocFromText(text)));
      }
    },
    isOneLine: () => {
      const view = viewRef.current;
      if (!view) {
        return true;
      }
      const { doc } = view.state;
      const first = view.coordsAtPos(TextSelection.atStart(doc).from, 1);
      const last = view.coordsAtPos(TextSelection.atEnd(doc).to, -1);
      return last.top < first.bottom;
    },
    pastedBytes: () =>
      viewRef.current ? pastedBytesOf(viewRef.current.state.doc) : 0,
    moveCaretToEnd: () => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      view.dispatch(
        view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)),
      );
    },
    replace: replaceDocument,
    scrollToStart,
    setValue: (text) => {
      replaceDocument(text);
      const view = viewRef.current;
      view?.updateState(withoutHistory(view.state));
    },
  }));

  const editLink = (transaction: (state: EditorState) => Transaction) => {
    const view = viewRef.current;
    if (view) {
      view.dispatch(transaction(view.state));
      view.focus();
    }
  };
  return (
    <>
      {hasLinks && <LinkOpener openerRef={openerRef} />}
      <Popover open={activeLink !== null && !menuOpen}>
        <LinkBarAnchor link={activeLink} viewRef={viewRef} />
        {activeLink && (
          <PopoverContent
            align="start"
            className="w-auto rounded-xl p-0"
            onCloseAutoFocus={preventDefault}
            // Escape closes the bar and goes no further, as for the slash menu:
            // what holds the box takes the next one as its own.
            onEscapeKeyDown={(event) => {
              event.stopPropagation();
              showLink(null);
            }}
            onFocusOutside={preventDefault}
            onInteractOutside={preventDefault}
            onOpenAutoFocus={preventDefault}
            side="top"
            sideOffset={6}
          >
            <div ref={linkBarRef}>
              <PromptLinkBar
                // A different link gets a fresh bar, never one still editing the last.
                key={`${activeLink.from}:${activeLink.href}`}
                link={activeLink}
                onDone={() => {
                  const view = viewRef.current;
                  view?.focus();
                  showLink(view ? linkAtCaret(view.state) : null);
                }}
                onEdit={(href) => {
                  editLink((state) =>
                    setLinkHref(
                      state,
                      activeLink,
                      href,
                      window.electron.process.platform,
                    ),
                  );
                }}
                onOpen={() => {
                  openLink(activeLink.href, false);
                }}
                onRemove={() => {
                  editLink((state) => removeLink(state, activeLink));
                }}
              />
            </div>
          </PopoverContent>
        )}
      </Popover>
      <Popover open={menuOpen}>
        {/* Fills the column it is placed in rather than carrying a height of its
          own: what there is room for is the composer's question to answer, and
          the scroller below takes whatever that turns out to be. */}
        <PopoverAnchor asChild>
          <div
            className="relative flex min-h-0 flex-1 flex-col"
            ref={columnRef}
          >
            {/* The fade masks the text only: the composer's background sits on
              the container around this, so the faded edge dissolves into it
              whichever theme is on. */}
            <div
              className={cn(
                "min-h-0 flex-1 overflow-y-auto scroll-fade-y",
                // The browser and `keepClearOfFade` bring the caret's line
                // to rest inside the fade rather than under it.
                "scroll-py-[min(1.5rem,25%)]",
                // A quote's card sits 6px past the words on both sides, and
                // on top as well when it opens the box.
                "has-data-quote:-mx-1.5 has-data-quote:px-1.5 has-[.ProseMirror>[data-quote]:first-child]:-mt-1.5",
              )}
              ref={mountRef}
            />
            {chips.map((chip) =>
              createPortal(
                chip.token.type === "app" ? (
                  <AppMention app={chip.token.app} />
                ) : chip.token.type === "project" ? (
                  <ProjectMention project={chip.token.project} />
                ) : chip.token.type === "pasted" ? (
                  <PastedTextChip
                    onClose={() => viewRef.current?.focus()}
                    onInsert={chip.token.insert}
                    text={chip.token.text}
                  />
                ) : chip.token.type === "quote" ? (
                  <PromptQuote
                    onRemove={chip.token.remove}
                    onShow={onShowQuote}
                    words={chip.token.words}
                  />
                ) : (
                  <SkillMentionByName
                    name={chip.token.name}
                    // The composer's own controls stay the tab order; a draft
                    // with several tokens should not put a stop at each one.
                    tabIndex={-1}
                  />
                ),
                chip.target,
                String(chip.id),
              ),
            )}
          </div>
        </PopoverAnchor>
        {/*
        The caret owns this menu, so the content must never take focus or claim
        the pointer: the editor keeps both, and closing is driven by where the
        caret ends up (`slash-menu.ts`) or by the editor losing focus. Radix is here
        for the portal and the zoom correction, not for its dismissal behavior --
        and not for where it lands either, which the composer decides so that a
        typed slash and the plus button open the same menu in the same place.

        The corner is the composer's own rather than the popover radius, for the
        same reason the width is the composer's: this is read against the edge of
        the box it hangs off. A row's is that corner less the 4px it sits in by,
        so a highlighted first or last row curves alongside it.
      */}
        <PopoverContent
          align="start"
          alignOffset={alignOffset}
          avoidCollisions={false}
          className="flex flex-col rounded-[20px] p-0 shadow-float-lg"
          maxHeight="18rem"
          onCloseAutoFocus={preventDefault}
          // The popover's layer takes Escape on the document before the editor
          // sees it, and marks it handled, so the menu is closed here. It goes
          // no further: what holds the box (a grown draft window) takes an
          // Escape from the editor as its own.
          onEscapeKeyDown={(event) => {
            event.stopPropagation();
            dispatchToMenu(closeSlashMenu);
          }}
          onFocusOutside={preventDefault}
          onInteractOutside={preventDefault}
          onOpenAutoFocus={preventDefault}
          side={side}
          sideOffset={sideOffset}
          style={{ width }}
        >
          <MenuScrollArea>
            {isUnanswered && (
              <div className="px-3 py-1.5 text-sm text-muted-foreground">
                No projects or apps match
              </div>
            )}
            {entries.map((entry, index) => (
              <Fragment
                key={
                  entry.type === "skill"
                    ? `skill:${entry.match.skill.id}`
                    : entry.type === "command"
                      ? `command:${entry.command.id}`
                      : entry.type === "app"
                        ? `app:${entry.app.slug}`
                        : `project:${entry.project.id}`
                }
              >
                {entries[index - 1]?.type !== entry.type && (
                  <MenuGroupHeader
                    className={index === 0 ? "mt-0 border-t-0" : undefined}
                    label={GROUP_LABELS[entry.type]}
                  />
                )}
                <MenuEntryButton
                  onHover={() => {
                    dispatchToMenu((state) => hoverSlashMenu(state, index));
                  }}
                  onSelect={() => {
                    selectEntry(entry);
                  }}
                  ref={(element) => {
                    if (index === selectedIndex && scroll) {
                      element?.scrollIntoView({ block: "nearest" });
                    }
                  }}
                  selected={index === selectedIndex}
                >
                  {entry.type === "skill" ? (
                    <SkillMenuRow
                      match={entry.match}
                      showSource={sharedSkillNames.has(entry.match.skill.name)}
                    />
                  ) : entry.type === "command" ? (
                    <CommandMenuRow command={entry.command} name={entry.name} />
                  ) : entry.type === "app" ? (
                    <AppMenuRow app={entry.app} ranges={entry.labelRanges} />
                  ) : (
                    <ProjectMenuRow
                      project={entry.project}
                      ranges={entry.labelRanges}
                    />
                  )}
                </MenuEntryButton>
              </Fragment>
            ))}
          </MenuScrollArea>
        </PopoverContent>
      </Popover>
    </>
  );
}

/** Opens a link from the box; `newTab` asks for a tab of its own. */
type OpenLink = (href: string, newTab: boolean) => void;

/**
 * Hands the editor a way to open its links: a plain open goes where the
 * surface opens a page, and a Cmd-click asks for a tab of its own, as a link
 * does anywhere else in the window.
 */
function LinkOpener({
  openerRef,
}: {
  openerRef: React.RefObject<OpenLink | null>;
}) {
  const gesturesFor = useGesturesFor();
  useLayoutEffect(() => {
    openerRef.current = (href, newTab) => {
      const gestures = gesturesFor({ kind: "page", url: href });
      (newTab
        ? (gestures.separate ?? gestures.primary)
        : gestures.primary
      )?.run();
    };
    return () => {
      openerRef.current = null;
    };
  });
  return null;
}

/**
 * Where the link bar hangs: over the start of the link, read whenever the bar
 * is placed, so it follows the line as the box scrolls or grows.
 *
 * Its own component so the anchor stays one object per link: Radix's popper
 * sets state whenever it is handed a new one, so a new anchor on every
 * keystroke leaves React a render owed after each one, and a long enough run
 * of typing ends in "Maximum update depth exceeded".
 */
function LinkBarAnchor({
  link,
  viewRef,
}: {
  link: PromptLink | null;
  viewRef: React.RefObject<EditorView | null>;
}) {
  const anchor = {
    getBoundingClientRect: () => {
      const view = viewRef.current;
      if (!view || !link || link.from > view.state.doc.content.size) {
        return new DOMRect();
      }
      const { bottom, left, top } = linkRect(view, link);
      return new DOMRect(left, top, 0, bottom - top);
    },
  };
  return <PopoverAnchor virtualRef={{ current: anchor }} />;
}

function hasLinksIn(state: EditorState) {
  return (promptLinksKey.getState(state)?.links.length ?? 0) > 0;
}

/** Whether two answers to "which link is the caret in" are the same link. */
function sameLink(a: PromptLink | null, b: PromptLink | null) {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.from === b.from &&
      a.to === b.to &&
      a.href === b.href &&
      a.labeled === b.labeled)
  );
}

// Wears the dropdown item's treatment without being one: this list is driven by
// the caret rather than by focus, so the row that would be focused is marked
// rather than actually focused.
function MenuEntryButton({
  children,
  onHover,
  onSelect,
  ref,
  selected,
}: {
  children: React.ReactNode;
  onHover: () => void;
  onSelect: () => void;
  ref: React.Ref<HTMLButtonElement>;
  selected: boolean;
}) {
  return (
    <button
      className={cn(
        "flex w-full items-center gap-2 rounded-2xl px-3 py-1.5 text-left text-sm text-foreground/60",
        selected && "bg-accent text-foreground",
      )}
      data-highlighted={selected ? "" : undefined}
      // Mousedown rather than click, and defaulted out, so choosing a row never
      // blurs the editor the choice is about to run against.
      onMouseDown={(event) => {
        event.preventDefault();
        onSelect();
      }}
      // Move rather than enter: the list can scroll out from under a cursor
      // that never moved, and that should not count as pointing at a row.
      onMouseMove={() => {
        if (!selected) {
          onHover();
        }
      }}
      ref={ref}
      type="button"
    >
      {children}
    </button>
  );
}

// An app command as the slash menu lists it: the name as typed and what it does.
function CommandMenuRow({
  command,
  name,
}: {
  command: ComposerCommand;
  name: string;
}) {
  return (
    <>
      <command.icon className="size-4 shrink-0 text-foreground" />
      <span className="shrink-0 text-sm font-medium">/{name}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {command.description}
      </span>
    </>
  );
}
