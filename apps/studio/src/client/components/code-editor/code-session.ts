// One code or text file open in CodeMirror: the editor, and the disk I/O
// around it. The contract is the Markdown editor's: saves are debounced and
// flushed on demand; a write that finds the file changed underneath it merges
// the disk text and tries again; a change on disk (the agent writing the file)
// arrives as the smallest edits that make it, kept out of undo, and its lines
// flash. All disk I/O runs through one queue, so a merge never interleaves
// with a save in flight.
import {
  type AskMark,
  stepAskMarks,
} from "@/client/components/window/ask-marks";
import {
  AGENT_FLASH_MS,
  createSaveQueue,
  flushOnLeave,
  type SaveStatus,
} from "@/client/lib/live-file";
import { CANT_SAVE_TEXT_FORMAT } from "@/client/components/read-only-note";
import { logger } from "@/client/lib/logger";
import { rpcClient } from "@/client/rpc/client";
import { syntaxLanguages } from "@/shared/syntax-highlight";
import { shownName } from "@instrument-org/shared";
import { history } from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from "@codemirror/language";
import { search, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import {
  Annotation,
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
  Text,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  showTooltip,
  type Tooltip,
  tooltips,
  WidgetType,
} from "@codemirror/view";

import { instrumentMark } from "../markdown-editor/icons";
import { type CodeFind, readCodeFind } from "./code-find";
import { CODE_EDITOR_KEYS } from "./keymap";
import {
  changesBetween,
  detectIndent,
  fileText,
  rebase,
  type TextForm,
  textForm,
} from "./text-sync";
import { codeHighlighting, propertyColors, studioEditorTheme } from "./theme";
import { windowApi } from "@/shared/window-api";

export interface CodeExternalChange {
  /** Where the first changed line starts, in the document as it now stands. */
  at: number;
  /** Whether the agent changed text the person had unsaved edits in. */
  overlapped: boolean;
}

export type CodeSession = ReturnType<typeof createCodeSession>;

export interface CodeSessionOptions {
  filename: string;
  /** Where the find card is drawn: CodeMirror places it as its search panel, and the host renders the card into it. */
  findHost: HTMLElement;
  hostPath: string;
  initial: { content: string; version: string };
  /** Asks about the selection: its words, where they are, and a box to stand the ask card by. */
  onAsk: (selection: {
    from: number;
    lines: [number, number];
    quote: string;
    rect: DOMRect;
    to: number;
  }) => void;
  onExternalChange: (change: CodeExternalChange) => void;
  /** The find as it stands after each change while it is open, and null once it closes. */
  onFind: (find: CodeFind | null) => void;
  onStatus: (status: SaveStatus, detail?: string, isTold?: boolean) => void;
  /**
   * The file on disk turned out to be in an encoding the app only reads: the
   * editor has gone read only, and what is still unsaved stays unsaved.
   */
  onUnsaveable: () => void;
  parent: HTMLElement;
  /** Whether the file is shown but not edited; it still follows the disk. */
  readOnly: boolean;
  /** Code wears line numbers; a text file reads as prose. */
  variant: "code" | "text";
  wrapLines: boolean;
}

interface DiskState {
  form: TextForm;
  /** The file's text exactly as it is on disk. */
  text: string;
  version: string;
}

/** The most lines one agent write lights up; past it, only the first ones flash. */
const FLASH_MAX_LINES = 400;

/** Marks the transaction that brings a disk change in, so it is not taken for typing. */
const external = Annotation.define<boolean>();

const addAskMark = StateEffect.define<AskMark>();
const setAskNumbers = StateEffect.define<{ id: string; n: number }[]>();
const askMarkLine = Decoration.mark({ class: "cm-ask-mark" });

/** A staged ask's number, at the end of its place. */
class AskBadge extends WidgetType {
  constructor(readonly n: number) {
    super();
  }
  eq(other: AskBadge) {
    return other.n === this.n;
  }
  ignoreEvent() {
    return true;
  }
  toDOM() {
    const badge = document.createElement("span");
    badge.className = "cm-ask-badge";
    badge.textContent = String(this.n);
    const slot = document.createElement("span");
    slot.className = "cm-ask-slot";
    slot.append(badge);
    return slot;
  }
}

/** The places staged asks point at, tinted, each with its number at its end, mapped through every edit. */
const askMarksField = StateField.define<AskMark[]>({
  create: () => [],
  provide: (field) =>
    EditorView.decorations.from(field, (marks) =>
      Decoration.set(
        marks.flatMap(({ from, n, to }) =>
          n === 0
            ? []
            : [
                ...(to > from ? [askMarkLine.range(from, to)] : []),
                Decoration.widget({
                  side: 1,
                  widget: new AskBadge(n),
                }).range(to),
              ],
        ),
        true,
      ),
    ),
  update: (marks, tr) => {
    let next = tr.docChanged
      ? stepAskMarks(marks, {
          map: (pos, assoc) => tr.changes.mapPos(pos, assoc),
        })
      : marks;
    for (const effect of tr.effects) {
      if (effect.is(addAskMark)) {
        next = stepAskMarks(next, { add: effect.value });
      } else if (effect.is(setAskNumbers)) {
        next = stepAskMarks(next, { numbers: effect.value });
      }
    }
    return next;
  },
});

const setFlash = StateEffect.define<{ from: number; to: number }[]>();
const clearFlash = StateEffect.define();
const flashLine = Decoration.line({ class: "cm-agent-flash" });

/** The lines an agent write touched, lit for a moment and moved along with edits. */
const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  provide: (field) => EditorView.decorations.from(field),
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(clearFlash)) {
        next = Decoration.none;
      } else if (effect.is(setFlash)) {
        const starts: number[] = [];
        for (const { from, to } of effect.value) {
          let line = tr.state.doc.lineAt(from);
          const end = tr.state.doc.lineAt(Math.min(to, tr.state.doc.length));
          while (starts.length < FLASH_MAX_LINES) {
            starts.push(line.from);
            if (line.number >= end.number) {
              break;
            }
            line = tr.state.doc.line(line.number + 1);
          }
        }
        const unique = [...new Set(starts)].sort((a, b) => a - b);
        next = Decoration.set(unique.map((at) => flashLine.range(at)));
      }
    }
    return next;
  },
});

export function createCodeSession(options: CodeSessionOptions) {
  const { initial, parent } = options;
  let { filename, hostPath } = options;
  const form = textForm(initial.content);
  let disk: DiskState = {
    form,
    text: initial.content,
    version: initial.version,
  };
  // The person's edits since the disk version, as changes over its text.
  let pending = ChangeSet.empty(
    Text.of(form.body.split(form.lineBreak)).length,
  );
  // The person's edits since the save in flight started, when there is one.
  let sinceSave: ChangeSet | null = null;
  let destroyed = false;
  let readOnly = options.readOnly;

  // Up first, empty, so everything below can refer to it; its document and
  // extensions are set once they are all defined.
  const view = new EditorView({ parent });
  view.scrollDOM.classList.add("scroll-fade-b");

  const language = new Compartment();
  const wrap = new Compartment();
  const lineSeparator = new Compartment();
  const editable = new Compartment();

  const bodyOf = (state: EditorState) =>
    state.doc.sliceString(0, state.doc.length, disk.form.lineBreak);
  const currentText = () => fileText(disk.form, bodyOf(view.state));

  // ---------------------------------------------------------------- disk queue

  const saves = createSaveQueue({
    label: "code editor",
    onStatus: options.onStatus,
    save,
  });
  const scheduleSave = saves.schedule;

  async function save() {
    const text = currentText();
    if (text === disk.text) {
      options.onStatus("saved");
      return;
    }
    if (readOnly) {
      throw new Error(CANT_SAVE_TEXT_FORMAT);
    }
    options.onStatus("saving");
    const base = disk;
    const unsavedAtStart = pending;
    sinceSave = ChangeSet.empty(view.state.doc.length);
    let r: Awaited<ReturnType<typeof rpcClient.files.write.call>>;
    try {
      r = await rpcClient.files.write.call({
        baseVersion: base.version,
        content: text,
        path: hostPath,
      });
    } catch (error) {
      pending = unsavedAtStart.compose(sinceSave);
      sinceSave = null;
      throw error;
    }
    // Typed while the write was in flight.
    const typed = sinceSave;
    sinceSave = null;
    if (r.ok) {
      disk = {
        form: { ...base.form, body: base.form.bom ? text.slice(1) : text },
        text,
        version: r.version,
      };
      pending = typed;
      options.onStatus("saved");
      if (!destroyed && currentText() !== disk.text) {
        scheduleSave();
      }
      return;
    }
    // The file changed after our last sync: everything on screen is still
    // unsaved against the old version. Merge the new one under it and save
    // again.
    pending = unsavedAtStart.compose(typed);
    mergeIn(r.content, r.version);
    scheduleSave(100);
  }

  /** The file changed on disk (or may have): read it and merge what changed. */
  const pull = () => {
    if (destroyed) {
      return;
    }
    saves.pull(async () => {
      const r = await rpcClient.files.read.call({ path: hostPath });
      if (destroyed) {
        return;
      }
      // Our own save's echo: the version we already hold.
      if (r.version !== disk.version && r.content !== disk.text) {
        mergeIn(r.content, r.version);
      }
      if (!r.saveable && !readOnly) {
        stopEditing();
      }
    });
  };

  /** Turns the editor read only once the file on disk can no longer be saved. */
  function stopEditing() {
    readOnly = true;
    saves.cancel();
    view.dispatch({
      effects: editable.reconfigure(EditorState.readOnly.of(true)),
    });
    options.onUnsaveable();
    if (currentText() !== disk.text) {
      options.onStatus("error", CANT_SAVE_TEXT_FORMAT);
    }
  }

  function mergeIn(content: string, version: string) {
    const before = disk;
    const next = textForm(content);
    if (next.lineBreak !== before.form.lineBreak) {
      replaceForm(content, version, next);
      return;
    }
    const theirs = changesBetween(
      before.form.body,
      next.body,
      before.form.lineBreak,
    );
    const { overlaps, theirsOnScreen, unsaved } = rebase(theirs, pending);
    const flashes: { from: number; to: number }[] = [];
    theirsOnScreen.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      flashes.push({ from: fromB, to: toB });
    });
    disk = {
      form: { ...before.form, body: next.body, bom: next.bom },
      text: content,
      version,
    };
    pending = unsaved;
    view.dispatch({
      annotations: [
        external.of(true),
        Transaction.addToHistory.of(false),
        Transaction.remote.of(true),
      ],
      changes: theirsOnScreen,
      effects: flashes.length > 0 ? setFlash.of(flashes) : [],
    });
    const first = flashes[0];
    if (first) {
      options.onExternalChange({ at: first.from, overlapped: overlaps > 0 });
    }
    if (currentText() !== disk.text) {
      scheduleSave();
    }
  }

  /**
   * The file came back with other line breaks (CRLF to LF, or the reverse).
   * The document is re-read in them, keeping the caret's line and column,
   * when the person has nothing unsaved; with unsaved edits theirs stand and
   * are saved over it in the breaks they were typed in.
   */
  function replaceForm(content: string, version: string, next: TextForm) {
    if (!pending.empty) {
      const asOurs = Text.of(next.body.split(disk.form.lineBreak));
      disk = { form: disk.form, text: content, version };
      pending = ChangeSet.of(
        [{ from: 0, insert: view.state.doc, to: asOurs.length }],
        asOurs.length,
      );
      options.onExternalChange({ at: 0, overlapped: true });
      scheduleSave();
      return;
    }
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const column = head - line.from;
    const doc = Text.of(next.body.split(next.lineBreak));
    const targetLine = doc.line(Math.min(line.number, doc.lines));
    const at = Math.min(targetLine.from + column, targetLine.to);
    disk = { form: next, text: content, version };
    pending = ChangeSet.empty(doc.length);
    view.dispatch({
      annotations: [
        external.of(true),
        Transaction.addToHistory.of(false),
        Transaction.remote.of(true),
      ],
      changes: { from: 0, insert: doc, to: view.state.doc.length },
      effects: lineSeparator.reconfigure(
        EditorState.lineSeparator.of(next.lineBreak),
      ),
      selection: EditorSelection.cursor(at),
    });
    options.onExternalChange({ at: 0, overlapped: false });
  }

  // ---------------------------------------------------------------- editor

  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  const ask = (state: EditorState) => {
    const { from, to } = state.selection.main;
    if (from === to) {
      return;
    }
    const start = view.coordsAtPos(from);
    const end = view.coordsAtPos(to);
    const left = Math.min(start?.left ?? 0, end?.left ?? 0);
    const top = start?.top ?? end?.top ?? 0;
    options.onAsk({
      from,
      lines: linesOf(state, from, to),
      quote: state.doc.sliceString(from, to, "\n"),
      rect: new DOMRect(
        left,
        top,
        Math.max(start?.right ?? 0, end?.right ?? 0) - left,
        (end?.bottom ?? top) - top,
      ),
      to,
    });
  };

  const sessionListener = EditorView.updateListener.of((update) => {
    for (const tr of update.transactions) {
      if (tr.docChanged && !tr.annotation(external)) {
        pending = pending.compose(tr.changes);
        sinceSave &&= sinceSave.compose(tr.changes);
      }
      if (tr.effects.some((effect) => effect.is(setFlash))) {
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
          if (!destroyed) {
            view.dispatch({ effects: clearFlash.of(null) });
          }
        }, AGENT_FLASH_MS);
      }
    }
    if (
      update.transactions.some(
        (tr) => tr.docChanged && !tr.annotation(external),
      )
    ) {
      scheduleSave();
    }
    // The find's readout follows the file, the selection and the query.
    const findOpen = searchPanelOpen(update.state);
    if (
      findOpen !== searchPanelOpen(update.startState) ||
      (findOpen &&
        (update.docChanged ||
          update.selectionSet ||
          update.transactions.some((tr) =>
            tr.effects.some((effect) => effect.is(setSearchQuery)),
          )))
    ) {
      options.onFind(findOpen ? readCodeFind(update.state) : null);
    }
  });

  // Pasted or dropped text takes the file's own line breaks, so a CRLF file
  // stays CRLF whatever the clipboard held.
  const normalizeBreaks = EditorView.clipboardInputFilter.of((text) =>
    text.replaceAll(/\r\n?|\n/g, disk.form.lineBreak),
  );

  // Files let go over the editor never go into the file: on a side's page
  // they open beside it as tabs (`useSidePagesTarget`), and anywhere else
  // nothing takes them, where the editor's own drop would read them in as
  // text and save it.
  const refuseFiles = EditorView.domEventHandlers({
    drop: (event) => event.dataTransfer?.types.includes("Files") ?? false,
  });

  // The main process hears when the editor takes and gives up the keyboard,
  // so the window's chords that are also this editor's keys reach it first
  // (`CODE_EDITOR_SHORTCUTS`). An editor torn down while it has the keyboard
  // fires no blur, so `destroy` gives it up too.
  let focused = false;
  const setFocused = (next: boolean) => {
    if (next !== focused) {
      focused = next;
      windowApi()?.codeEditorFocus?.(next);
    }
  };
  const reportFocus = EditorView.domEventObservers({
    blur: () => {
      setFocused(false);
    },
    focus: () => {
      setFocused(true);
      // The window hands the editor the keyboard by focusing its content
      // (`keyboard-home.ts`), and the browser puts the selection at its start.
      // CodeMirror puts its own caret back only when it reads that within
      // 200ms of the focus, which a busy window misses, so the caret is
      // written to the page as the focus lands.
      view.focus();
    },
  });

  view.setState(
    EditorState.create({
      doc: Text.of(form.body.split(form.lineBreak)),
      extensions: [
        lineSeparator.of(EditorState.lineSeparator.of(form.lineBreak)),
        options.variant === "code"
          ? [lineNumbers(), highlightActiveLineGutter()]
          : [],
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        indentUnit.of(detectIndent(form.body)),
        EditorState.tabSize.of(4),
        EditorState.allowMultipleSelections.of(true),
        editable.of(EditorState.readOnly.of(options.readOnly)),
        search({ createPanel: () => ({ dom: options.findHost, top: true }) }),
        keymap.of(CODE_EDITOR_KEYS),
        reportFocus,
        refuseFiles,
        codeHighlighting,
        language.of([]),
        wrap.of(options.wrapLines ? EditorView.lineWrapping : []),
        studioEditorTheme,
        // Keeps the caret's line above the 24px fade at the bottom.
        EditorView.scrollMargins.of(() => ({ bottom: 24 })),
        flashField,
        askMarksField,
        options.readOnly ? [] : askTooltip(ask),
        sessionListener,
        normalizeBreaks,
        EditorView.contentAttributes.of(() => ({
          "aria-label": filename,
          spellcheck: "false",
        })),
      ],
    }),
  );

  // The language is read from the file's name and loaded on demand; the file
  // is on screen as plain text until it arrives.
  let description: LanguageDescription | null = null;
  const readLanguage = () => {
    const named =
      options.variant === "code"
        ? LanguageDescription.matchFilename(syntaxLanguages, filename)
        : null;
    if (named === description) {
      return;
    }
    description = named;
    if (!named) {
      view.dispatch({ effects: language.reconfigure([]) });
      return;
    }
    void named.load().then(
      (support) => {
        if (destroyed || named !== description) {
          return;
        }
        const properties = propertyColors(named.name);
        view.dispatch({
          effects: language.reconfigure([
            support,
            properties.length > 0
              ? syntaxHighlighting(
                  HighlightStyle.define(properties, {
                    scope: support.language,
                  }),
                )
              : [],
          ]),
        });
      },
      (error: unknown) => {
        logger.debug("code editor: no language for", filename, error);
      },
    );
  };
  readLanguage();

  const stopFlushOnLeave = flushOnLeave(saves.flush, view.dom);

  return {
    /**
     * Marks a staged ask's place, numbered once `setAskNumbers` names it; a
     * place whose text no longer reads as it did is not marked.
     */
    addAskMark: (id: string, from: number, to: number, quote?: string) => {
      const { doc } = view.state;
      if (
        to > doc.length ||
        (quote !== undefined && doc.sliceString(from, to, "\n") !== quote)
      ) {
        return;
      }
      view.dispatch({ effects: addAskMark.of({ from, id, n: 0, to }) });
    },
    /** Where each staged ask's mark stands now, for putting them back on a later mount. */
    askMarks: () =>
      view.state.field(askMarksField).map(({ from, id, to }) => ({
        from,
        id,
        to,
      })),
    currentText,
    /** Saves what is unsaved, then tears the editor down. */
    destroy: async () => {
      if (destroyed) {
        return;
      }
      setFocused(false);
      stopFlushOnLeave();
      await saves.flush({ isLast: true });
      destroyed = true;
      clearTimeout(flashTimer);
      saves.cancel();
      view.destroy();
    },
    disk: () => disk,
    discard: saves.discard,
    flush: saves.flush,
    hasFailed: saves.hasFailed,
    isUnsaved: saves.isUnsaved,
    /** The file was renamed or moved: it goes on being edited, as it stands, at its new path. */
    moveTo: (next: string) => {
      if (next === hostPath) {
        return;
      }
      hostPath = next;
      filename = shownName(next);
      readLanguage();
      saves.moved();
    },
    /** Whether nothing is waiting to be written. */
    idle: async () => (await saves.idle()) && currentText() === disk.text,
    pull,
    /** Saves again now, after a save that failed. */
    retrySave: () => {
      scheduleSave(0);
    },
    /** Scrolls a staged ask's place into view and selects it. */
    revealAskMark: (id: string) => {
      const place = view.state
        .field(askMarksField)
        .find((entry) => entry.id === id);
      if (!place) {
        return;
      }
      view.dispatch({
        effects: EditorView.scrollIntoView(place.from, { y: "center" }),
        selection: EditorSelection.range(place.from, place.to),
      });
    },
    /** The staged asks this file holds, numbered; a mark whose ask is gone goes too. */
    setAskNumbers: (numbers: { id: string; n: number }[]) => {
      view.dispatch({ effects: setAskNumbers.of(numbers) });
    },
    setWrapLines: (on: boolean) => {
      view.dispatch({
        effects: wrap.reconfigure(on ? EditorView.lineWrapping : []),
      });
    },
    view,
  };
}

/** The Ask button over a selection, as a CodeMirror tooltip. */
function askTooltip(onAsk: (state: EditorState) => void): Extension {
  const tooltipsFor = (state: EditorState): readonly Tooltip[] => {
    const range = state.selection.main;
    if (range.empty || state.selection.ranges.length > 1) {
      return [];
    }
    return [
      {
        above: true,
        arrow: false,
        create: (view) => {
          const dom = document.createElement("div");
          dom.className = "cm-ask-tooltip";
          const button = document.createElement("button");
          button.type = "button";
          button.className = "code-ask";
          button.innerHTML = `${instrumentMark(14)}<span>Comment</span>`;
          // Pressing it must not move the caret out of the selection it asks about.
          button.addEventListener("mousedown", (event) => {
            event.preventDefault();
          });
          button.addEventListener("click", () => {
            onAsk(view.state);
          });
          dom.append(button);
          return { dom };
        },
        pos: Math.min(range.head, range.anchor),
        strictSide: false,
      },
    ];
  };
  const field = StateField.define<readonly Tooltip[]>({
    create: tooltipsFor,
    provide: (f) => showTooltip.computeN([f], (state) => state.field(f)),
    update: (value, tr) =>
      tr.docChanged || tr.selection ? tooltipsFor(tr.state) : value,
  });
  // Held inside the editor's visible box rather than the whole window, so in
  // a narrow pane it does not stand over the pane's edge or past the window's.
  const space = tooltips({
    tooltipSpace: (view) => {
      const box = view.scrollDOM.getBoundingClientRect();
      const pad = 8;
      return {
        bottom: Math.min(box.bottom, innerHeight) - pad,
        left: Math.max(box.left, 0) + pad,
        right: Math.min(box.right, document.documentElement.clientWidth) - pad,
        top: Math.max(box.top, 0) + pad,
      };
    },
  });
  return [field, space];
}

/** The first line and the last a selection covers, 1-based; one ending at a line's start stops on the line before. */
function linesOf(state: EditorState, from: number, to: number) {
  const first = state.doc.lineAt(from).number;
  const endLine = state.doc.lineAt(to);
  const last =
    to > from && endLine.from === to && endLine.number > first
      ? endLine.number - 1
      : endLine.number;
  return [first, last] satisfies [number, number];
}
