import {
  type AskMark,
  stepAskMarks,
} from "@/client/components/window/ask-marks";
// One Markdown file open in the Milkdown editor: the editor itself, and the
// disk I/O around it. Saves are debounced and flushed on demand; a write that
// finds the file changed underneath it merges the disk text and tries again;
// a change on disk (the agent writing the file) merges into the editor as the
// minimal edits it made and flashes the blocks it touched. All disk I/O runs
// through one queue, so a merge never interleaves with a save in flight.
import {
  AGENT_FLASH_MS,
  createSaveQueue,
  flushOnLeave,
  type SaveStatus,
} from "@/client/lib/live-file";
import { type OpenTarget } from "@/shared/open-target";
import { rpcClient } from "@/client/rpc/client";
import { splitFrontMatter } from "@instrument-org/shared";
import { Crepe } from "@milkdown/crepe";
import {
  commandsCtx,
  editorViewCtx,
  parserCtx,
  serializerCtx,
} from "@milkdown/kit/core";
import { uploadConfig } from "@milkdown/kit/plugin/upload";
import {
  clearTextInCurrentBlockCommand,
  wrapInBlockquoteCommand,
  htmlSchema,
} from "@milkdown/kit/preset/commonmark";
import { type Node as PMNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeViewConstructor,
} from "@milkdown/kit/prose/view";
import { $prose, $view } from "@milkdown/kit/utils";

import { installBlockHandle } from "./block-handle";
import { calloutsPlugin, NEW_CALLOUT_MARKER } from "./callouts";
import { highlightMark, highlightSyntax } from "./highlight";
import { wikilinkMark, wikilinkSyntax } from "./wikilinks";
import { installBlockMenu } from "./block-menu";
import {
  codeBlockInfo,
  decorateCodeBlocks,
  renderPreview,
} from "./code-blocks";
import {
  BLOCK_EDIT_ICONS,
  CODE_MIRROR_SETUP,
  configureMarkdown,
  LINK_TOOLTIP_ICONS,
  nearCaretPlugin,
  setUpDividers,
  TABLE_ICONS,
  TOOLBAR_ICONS,
} from "./crepe-setup";
import {
  childrenOf,
  createDocSync,
  type DiskState,
  type FlashRange,
  flushDomObserver,
  mapPos,
} from "./doc-sync";
import { createHtmlView, htmlStructurePlugin } from "./html-render";
import { icon, instrumentMark } from "./icons";
import {
  fileUploader,
  imageTags,
  imageView,
  imageWidth,
  insertFiles,
  obsidianEmbeds,
} from "./images";
import { linkFoldsPlugin } from "./link-folds";
import { type LinkPlace, linksPlugin } from "./links";
import { fitSelectionToolbar, fitSlashMenu } from "./toolbar-fit";

export type EditorSession = Awaited<ReturnType<typeof createEditorSession>>;

export interface EditorSessionOptions {
  hostPath: string;
  initial: { content: string; version: string };
  /** Asks about the selection: its words, where they are, and a box to stand the ask card by. */
  onAsk: (selection: AskSelection) => void;
  onExternalChange: (change: ExternalChange) => void;
  onFrontMatter: (fm: string) => void;
  /** Opens what a followed link names, where its gesture asked. */
  onOpenLink: (target: OpenTarget, place: LinkPlace) => void;
  onStatus: (status: SaveStatus, detail?: string, isTold?: boolean) => void;
  /** The file on disk turned out to be in an encoding the app only reads. */
  onUnsaveable: () => void;
  /** Draws a fence Studio shows as something other than code; the element is filled in by the caller. */
  renderFence: (language: string, content: string) => null | string;
  /** Where an image's picture is read from, which can take a look around the file's Obsidian vault. */
  findImageSrc: (src: string) => Promise<string> | string;
  /** Where a picture in the file's HTML is read from. */
  resolveSrc: (src: string) => string;
  /** Shows the file without editing it: nothing can be typed, and nothing is written back. */
  readOnly?: boolean;
  root: HTMLElement;
}

export interface ExternalChange {
  /** The top-level block the change touched first, as drawn. */
  element: HTMLElement | null;
  /** Whether the person's version of a block was kept over the agent's. */
  keptYours: boolean;
  result: string;
}

interface AskSelection {
  /** The kind of block the selection starts in, as a reader names it: "Heading", "Paragraph". */
  block?: string;
  from: number;
  lines?: [number, number];
  quote: string;
  /** Where the selection stands on screen as it was asked about. */
  rect: DOMRect;
  to: number;
}

const flashKey = new PluginKey<FlashRange[] | null>("agent-flash");
const askMarkKey = new PluginKey<AskMark[]>("ask-marks");

/** What a top-level block is called where an ask names its place. */
const BLOCK_NAMES: Record<string, string> = {
  blockquote: "Quote",
  bullet_list: "List",
  code_block: "Code block",
  heading: "Heading",
  html: "HTML",
  image: "Image",
  ordered_list: "List",
  paragraph: "Paragraph",
  table: "Table",
};

const ASK_ICON = `<span class="md-ask">${instrumentMark(14)}<span>Comment</span></span>`;

export async function createEditorSession(options: EditorSessionOptions) {
  const { initial, root } = options;
  let { hostPath } = options;
  let crepe: Crepe | null = null;
  let viewRef: EditorView | null = null;
  const view = () => {
    if (!viewRef) {
      throw new Error("the editor is not up");
    }
    return viewRef;
  };
  let parser: ((md: string) => PMNode) | null = null;
  let serializer: ((doc: PMNode) => string) | null = null;
  const sync = createDocSync({
    parse: (md) => {
      if (!parser) {
        throw new Error("the editor is not up");
      }
      return parser(md);
    },
    serialize: (doc) => {
      if (!serializer) {
        throw new Error("the editor is not up");
      }
      return serializer(doc);
    },
    view,
  });

  let disk: DiskState | null = null;
  // Every write that landed, with the text it replaced, for the invariant
  // check to read back in development.
  const writeLog: { base: string; content: string }[] = [];
  // Front matter edited in the card, until it is saved.
  let fmLocal: null | string = null;
  let destroyed = false;
  let applyingExternal = false;

  const currentFrontMatter = () => fmLocal ?? disk?.fm ?? "";
  const currentText = () => {
    if (!disk) {
      return initial.content;
    }
    return currentFrontMatter() + sync.splicedBody(view().state.doc, disk);
  };

  // ---------------------------------------------------------------- disk queue

  const saves = createSaveQueue({
    label: "markdown editor",
    onStatus: options.onStatus,
    save,
  });
  const scheduleSave = saves.schedule;

  async function save() {
    if (!disk || options.readOnly) {
      return;
    }
    flushDomObserver(view());
    const text = currentText();
    if (text === disk.text) {
      if (fmLocal === disk.fm) {
        fmLocal = null;
      }
      options.onStatus("saved");
      return;
    }
    options.onStatus("saving");
    const base = disk;
    const r = await rpcClient.files.write.call({
      baseVersion: base.version,
      content: text,
      path: hostPath,
    });
    if (r.ok) {
      if (import.meta.env.DEV) {
        writeLog.push({ base: base.text, content: text });
      }
      disk = sync.diskAfterSave(base, text, r.version);
      if (fmLocal === disk.fm) {
        fmLocal = null;
      }
      options.onStatus("saved");
      // Typed while the write was in flight.
      if (!destroyed && currentText() !== disk.text) {
        scheduleSave();
      }
      return;
    }
    // The file changed after our last sync. Merge it under our edits, then
    // save again against the new version.
    mergeIn(r.content, r.version);
    scheduleSave(100);
  }

  /** The file changed on disk (or may have): read it and merge what changed. */
  const pull = () => {
    if (destroyed) {
      return;
    }
    saves.pull(async () => {
      if (!disk) {
        return;
      }
      const r = await rpcClient.files.read.call({ path: hostPath });
      if (!r.saveable) {
        options.onUnsaveable();
        return;
      }
      // Our own save's echo: the version we already hold.
      if (r.version === disk.version || r.content === disk.text) {
        return;
      }
      mergeIn(r.content, r.version);
    });
  };

  function mergeIn(content: string, version: string) {
    if (!disk) {
      return;
    }
    const before = disk;
    let merged: ReturnType<typeof sync.merge>;
    applyingExternal = true;
    try {
      merged = sync.merge(before, content, version, (tr, flashes) => {
        tr.setMeta(flashKey, flashes);
      });
    } catch (error) {
      options.onStatus(
        "error",
        `Couldn’t read the new file (${error instanceof Error ? error.message : "unknown"})`,
      );
      return;
    } finally {
      applyingExternal = false;
    }
    const { conflicts, flashes, next } = merged;
    let { result } = merged;
    // Front matter: take theirs unless the person has an unsaved card edit.
    const fmChanged = next.fm !== before.fm;
    let keptYours = conflicts > 0;
    if (fmLocal === before.fm || fmLocal === next.fm) {
      fmLocal = null;
    } else if (fmLocal !== null && fmChanged) {
      const line = "Instrument also changed properties you were editing.";
      result = keptYours ? `${result} ${line}` : line;
      keptYours = true;
    }
    disk = next;
    if (fmChanged && fmLocal === null) {
      options.onFrontMatter(next.fm);
    }
    const firstFlash = flashes[0];
    let element: HTMLElement | null = null;
    if (firstFlash) {
      const v = view();
      const $pos = v.state.doc.resolve(
        Math.min(firstFlash.from, v.state.doc.content.size),
      );
      const top = $pos.depth > 0 ? $pos.before(1) : firstFlash.from;
      const dom = v.nodeDOM(top);
      element = dom instanceof HTMLElement ? dom : null;
    }
    options.onExternalChange({
      element: element ?? (fmChanged ? root : null),
      keptYours,
      result,
    });
    if (currentText() !== disk.text) {
      scheduleSave();
    }
  }

  // ---------------------------------------------------------------- plugins

  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  // Set once the editor is up.
  let onDocChange: (() => void) | null = null;

  /** Reports local doc changes (for autosave) and flashes blocks an external change touched. */
  const sessionPlugin = $prose(
    () =>
      new Plugin<FlashRange[] | null>({
        key: flashKey,
        props: {
          decorations(state) {
            const ranges = flashKey.getState(state);
            if (!ranges?.length) {
              return null;
            }
            const decos: Decoration[] = [];
            for (const { node, offset: pos } of childrenOf(state.doc)) {
              if (
                ranges.some(
                  (r) =>
                    pos + node.nodeSize > r.from &&
                    pos <= Math.max(r.from, r.to),
                )
              ) {
                decos.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: "agent-flash",
                  }),
                );
              }
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
        // Flashed ranges are kept as positions and decorated on demand: node
        // decorations mapped through setNodeMarkup (heading ids) get dropped.
        state: {
          apply(tr, ranges) {
            if (tr.getMeta("flash-clear")) {
              return null;
            }
            const f = tr.getMeta(flashKey) as FlashRange[] | undefined;
            if (f) {
              return f;
            }
            if (!ranges || !tr.docChanged) {
              return ranges;
            }
            return ranges.map((r) => ({
              from: mapPos(tr.mapping, r.from, -1),
              to: mapPos(tr.mapping, r.to, 1),
            }));
          },
          init: () => null,
        },
        view: () => ({
          update(v, prev) {
            const ranges = flashKey.getState(v.state);
            if (ranges && ranges !== flashKey.getState(prev)) {
              clearTimeout(flashTimer);
              flashTimer = setTimeout(() => {
                if (destroyed) {
                  return;
                }
                // See mergeIn: pending keystrokes first.
                flushDomObserver(v);
                v.dispatch(v.state.tr.setMeta("flash-clear", true));
              }, AGENT_FLASH_MS);
            }
            if (v.state.doc !== prev.doc && !applyingExternal && disk) {
              scheduleSave();
            }
            if (v.state.doc !== prev.doc) {
              onDocChange?.();
            }
          },
        }),
      }),
  );

  const images = imageView(options.findImageSrc, options.onOpenLink);

  /** The folder a file given to the file is put in and linked from: the file's own. */
  const folder = () => hostPath.replace(/[^/\\]*$/, "");

  /** The slash menu's Image and File: the system's picker, then the files go in as a drop would put them. */
  const pickFiles = (accept: string) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = true;
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])];
      if (files.length > 0) {
        void insertFiles(view(), folder(), files);
      }
    });
    input.click();
  };

  /**
   * Raw HTML, rendered as Studio's viewer renders it: sanitized to GitHub's
   * allow-list, so no script, style, iframe or handler in the file ever runs
   * here. Clicking a rendered node edits its source in a popover. The node
   * keeps the source verbatim, so an untouched block saves byte-identical.
   */
  const renderHtml: NodeViewConstructor = (node, pmView, getPos, decorations) =>
    createHtmlView({
      decorations,
      getPos,
      node,
      resolveSrc: options.resolveSrc,
      view: pmView,
    });
  const htmlView = $view(htmlSchema.node, () => renderHtml);
  const htmlContainerPlugin = $prose(() => htmlStructurePlugin());
  const links = linksPlugin({
    folder,
    hostPath: () => hostPath,
    open: options.onOpenLink,
    root,
  });

  /**
   * The places staged asks point at, tinted, each with its number at its
   * end. Kept as positions and mapped through every edit, the person's and
   * the agent's alike, so a marker stays on its words.
   */
  const askMarksPlugin = $prose(
    () =>
      new Plugin<AskMark[]>({
        key: askMarkKey,
        props: {
          decorations(state) {
            const marks = askMarkKey.getState(state) ?? [];
            if (marks.length === 0) {
              return null;
            }
            const size = state.doc.content.size;
            return DecorationSet.create(
              state.doc,
              marks.flatMap((mark) => {
                // Numbered once the window has it among its asks.
                if (mark.n === 0) {
                  return [];
                }
                const from = Math.min(mark.from, size);
                const to = Math.min(mark.to, size);
                return [
                  ...(to > from
                    ? [Decoration.inline(from, to, { class: "md-ask-mark" })]
                    : []),
                  Decoration.widget(to, () => askBadge(mark.n), {
                    ignoreSelection: true,
                    key: `ask-${mark.id}-${mark.n}`,
                    side: 1,
                  }),
                ];
              }),
            );
          },
        },
        state: {
          apply(tr, marks) {
            // What `addAskMark` and `setAskNumbers` below dispatch.
            const meta = tr.getMeta(askMarkKey) as
              | undefined
              | { add?: AskMark; numbers?: { id: string; n: number }[] };
            return stepAskMarks(marks, {
              ...meta,
              ...(tr.docChanged
                ? {
                    map: (pos: number, assoc: -1 | 1) =>
                      mapPos(tr.mapping, pos, assoc),
                  }
                : {}),
            });
          },
          init: () => [],
        },
      }),
  );

  // ---------------------------------------------------------------- boot

  const ask = () => {
    const v = view();
    const { $from, from, to } = v.state.selection;
    if (from === to || !disk) {
      return;
    }
    flushDomObserver(v);
    // The toolbar re-reads only on a change to the selection or the document,
    // never on focus moving to the ask card, so it is put away here; the next
    // selection brings it back.
    const toolbar = root.querySelector<HTMLElement>(".milkdown-toolbar");
    if (toolbar) {
      toolbar.dataset.show = "false";
    }
    const quote = v.state.doc.textBetween(from, to, "\n", " ");
    const lines = sync.sourceLines(v.state.doc, disk, from, to, quote);
    const start = v.coordsAtPos(from);
    const end = v.coordsAtPos(to);
    const left = Math.min(start.left, end.left);
    const block =
      $from.depth > 0 ? BLOCK_NAMES[$from.node(1).type.name] : undefined;
    options.onAsk({
      ...(block ? { block } : {}),
      from,
      quote,
      rect: new DOMRect(
        left,
        start.top,
        Math.max(start.right, end.right) - left,
        end.bottom - start.top,
      ),
      to,
      ...(lines ? { lines } : {}),
    });
  };

  // Crepe's image block is lossy by design (it stores the alt text as a size
  // ratio), so the plain commonmark image, with the view above, is used.
  const editor = new Crepe({
    defaultValue: splitFrontMatter(initial.content).body,
    featureConfigs: {
      [Crepe.Feature.BlockEdit]: {
        ...BLOCK_EDIT_ICONS,
        // Close to the text, so the handle fits in the document's gutter.
        blockHandle: { getOffset: () => 4 },
        buildMenu: (builder) => {
          const advanced = builder.getGroup("advanced");
          advanced.addItem("image", {
            icon: icon("image", 16),
            label: "Image",
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
              pickFiles("image/*");
            },
          });
          builder.getGroup("text").addItem("callout", {
            icon: icon("info", 16),
            label: "Callout",
            onRun: (ctx) => {
              const commands = ctx.get(commandsCtx);
              commands.call(clearTextInCurrentBlockCommand.key);
              commands.call(wrapInBlockquoteCommand.key);
              const v = view();
              const { hardbreak } = v.state.schema.nodes;
              v.dispatch(
                v.state.tr.insert(v.state.selection.from, [
                  v.state.schema.text(NEW_CALLOUT_MARKER),
                  ...(hardbreak ? [hardbreak.create({ isInline: true })] : []),
                ]),
              );
            },
          });
          advanced.addItem("file", {
            icon: icon("paperclip", 16),
            label: "File",
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
              pickFiles("");
            },
          });
        },
      },
      [Crepe.Feature.CodeMirror]: {
        ...CODE_MIRROR_SETUP,
        // Diagrams, messages and math read as what they draw; "Edit" shows the source.
        previewLabel: "Preview",
        previewOnlyByDefault: true,
        previewToggleIcon: (previewOnly) =>
          icon(previewOnly ? "pencilSimple" : "check", 12),
        previewToggleText: (previewOnly) => (previewOnly ? "Edit" : "Done"),
        renderPreview: renderPreview(options.renderFence),
      },
      [Crepe.Feature.LinkTooltip]: LINK_TOOLTIP_ICONS,
      [Crepe.Feature.Placeholder]: { mode: "block", text: "Type / for blocks" },
      [Crepe.Feature.Table]: {
        ...TABLE_ICONS,
        // A click puts the caret where it lands. With the cell selected
        // whole, the next letter typed would replace what it says.
        selectCellOnClick: false,
      },
      [Crepe.Feature.Toolbar]: {
        ...TOOLBAR_ICONS,
        buildToolbar: (builder) => {
          builder.addGroup("ask", "Comment").addItem("ask", {
            active: () => false,
            icon: ASK_ICON,
            label: "Comment",
            onRun: ask,
          });
        },
      },
    },
    features: {
      [Crepe.Feature.AI]: false,
      [Crepe.Feature.ImageBlock]: false,
      [Crepe.Feature.TopBar]: false,
      ...(options.readOnly ? { [Crepe.Feature.Placeholder]: false } : {}),
    },
    root,
  });
  crepe = editor;
  configureMarkdown(editor.editor);
  // A file pasted or dropped in is put beside the file and linked by its
  // relative path; Crepe's own uploader links a picture as a `blob:` address,
  // which is gone once the page reloads, and drops anything else.
  editor.editor.config((ctx) => {
    ctx.update(uploadConfig.key, (prev) => ({
      ...prev,
      uploader: fileUploader(folder),
      uploadWidgetFactory: (pos, spec) =>
        Decoration.widget(pos, document.createElement("span"), spec),
    }));
  });
  editor.editor
    .use(codeBlockInfo)
    .use(sessionPlugin)
    .use(imageTags)
    .use(obsidianEmbeds)
    .use(imageWidth)
    .use(images)
    .use(htmlView)
    .use(htmlContainerPlugin)
    .use(nearCaretPlugin)
    .use(links.plugin)
    .use(linkFoldsPlugin())
    .use(highlightSyntax)
    .use(highlightMark)
    .use(wikilinkSyntax)
    .use(wikilinkMark)
    .use(calloutsPlugin)
    .use(askMarksPlugin);
  await setUpDividers(editor.editor);
  await editor.create();
  if (options.readOnly) {
    editor.setReadonly(true);
    // The stylesheet leaves out what only editing uses: the block handle.
    root.dataset.readOnly = "";
  }
  editor.editor.action((ctx) => {
    viewRef = ctx.get(editorViewCtx);
    parser = ctx.get(parserCtx);
    serializer = ctx.get(serializerCtx);
  });
  const pmView = view();
  guardListItemRestore(pmView);
  const code = decorateCodeBlocks(pmView, root);
  const removeBlockMenu = installBlockMenu(pmView, {
    serializeNode: (node) =>
      serializer
        ? serializer(pmView.state.schema.topNodeType.create(null, [node]))
        : "",
  });
  onDocChange = code.schedule;
  code.schedule();
  disk = sync.loadDisk(initial.content, initial.version);
  options.onFrontMatter(disk.fm);
  options.onStatus("saved");

  const stopFlushOnLeave = flushOnLeave(saves.flush, root);
  const stopFittingToolbar = fitSelectionToolbar(root, () => {
    const { from, to } = pmView.state.selection;
    return {
      bottom: pmView.coordsAtPos(to).bottom,
      top: pmView.coordsAtPos(from).top,
    };
  });
  const stopFittingSlashMenu = fitSlashMenu(root, () => {
    const { from } = pmView.state.selection;
    const at = pmView.coordsAtPos(from);
    return { bottom: at.bottom, top: at.top };
  });
  const removeBlockHandle = editor.editor.action((ctx) =>
    installBlockHandle(ctx, root),
  );

  const handle = {
    /**
     * Marks a staged ask's place, numbered once `setAskNumbers` names it; a
     * place whose words no longer read as they did is not marked.
     */
    addAskMark: (id: string, from: number, to: number, quote?: string) => {
      const v = view();
      const size = v.state.doc.content.size;
      if (
        to > size ||
        (quote !== undefined &&
          v.state.doc.textBetween(from, to, "\n", " ") !== quote)
      ) {
        return;
      }
      v.dispatch(
        v.state.tr.setMeta(askMarkKey, {
          add: { from, id, n: 0, to },
        }),
      );
    },
    /** Where each staged ask's mark stands now, for putting them back on a later mount. */
    askMarks: () =>
      (askMarkKey.getState(view().state) ?? []).map(({ from, id, to }) => ({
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
      stopFlushOnLeave();
      await saves.flush({ isLast: true });
      destroyed = true;
      clearTimeout(flashTimer);
      saves.cancel();
      code.destroy();
      removeBlockMenu();
      stopFittingToolbar();
      stopFittingSlashMenu();
      removeBlockHandle();
      await crepe?.destroy();
      crepe = null;
    },
    disk: () => disk,
    discard: saves.discard,
    flush: saves.flush,
    hasFailed: saves.hasFailed,
    isUnsaved: saves.isUnsaved,
    frontMatter: currentFrontMatter,
    /** Whether nothing is waiting to be written. */
    idle: async () =>
      (await saves.idle()) && disk !== null && currentText() === disk.text,
    lastSplice: sync.lastSplice,
    /** The file was renamed or moved: it goes on being edited, as it stands, at its new path. */
    moveTo: (next: string) => {
      if (next !== hostPath) {
        hostPath = next;
        links.moved();
        saves.moved();
      }
    },
    pull,
    /** Saves again now, after a save that failed. */
    retrySave: () => {
      scheduleSave(0);
    },
    /** Scrolls a staged ask's place into view and selects it. */
    revealAskMark: (id: string) => {
      const v = view();
      const mark = askMarkKey
        .getState(v.state)
        ?.find((entry) => entry.id === id);
      if (!mark) {
        return;
      }
      const size = v.state.doc.content.size;
      v.dispatch(
        v.state.tr
          .setSelection(
            TextSelection.create(
              v.state.doc,
              Math.min(mark.from, size),
              Math.min(mark.to, size),
            ),
          )
          .scrollIntoView(),
      );
    },
    /** The staged asks this document holds, numbered; a mark whose ask is gone goes too. */
    setAskNumbers: (numbers: { id: string; n: number }[]) => {
      const v = view();
      v.dispatch(v.state.tr.setMeta(askMarkKey, { numbers }));
    },
    /** Replaces the front matter with the card's edit; saved like typing. */
    setFrontMatter: (next: string) => {
      fmLocal = next;
      scheduleSave();
    },
    view,
    writeLog,
  };
  return handle;
}

/** A staged ask's number, as the badge at the end of its place. */
function askBadge(n: number) {
  const badge = document.createElement("span");
  badge.className = "md-ask-badge";
  badge.textContent = String(n);
  const slot = document.createElement("span");
  slot.className = "md-ask-slot";
  slot.contentEditable = "false";
  slot.append(badge);
  return slot;
}

/**
 * Crepe's list item view (bullets, task checkboxes) reads the selection when
 * it mounts and dispatches that same selection one animation frame later, to
 * re-sync the DOM selection after it moves its content. Whatever happened in
 * that frame is undone: a character typed then lands before the space typed
 * just ahead of it, and a caret placed elsewhere jumps back. List items mount
 * whenever a merged agent edit or its flash redraws a list, so this struck
 * while the person typed. The wrapper lets that restore through only while
 * nothing has moved since the mount; otherwise it re-applies the current
 * selection, which re-syncs the DOM just the same.
 */
function guardListItemRestore(pmView: EditorView) {
  const make = pmView.props.nodeViews?.list_item;
  if (!make) {
    return;
  }
  const listItem: NodeViewConstructor = (node, v, ...rest) => {
    const mountDoc = v.state.doc;
    const mountSel = v.state.selection;
    let fresh = true;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        fresh = false;
      }),
    );
    const dispatch = (tr: ReturnType<EditorView["state"]["tr"]["setMeta"]>) => {
      if (
        fresh &&
        !tr.docChanged &&
        tr.selectionSet &&
        (v.state.doc !== mountDoc || !v.state.selection.eq(mountSel))
      ) {
        fresh = false;
        v.dispatch(v.state.tr.setSelection(v.state.selection));
        return;
      }
      v.dispatch(tr);
    };
    const proxy = new Proxy(v, {
      get: (target, key) => {
        if (key === "dispatch") {
          return dispatch;
        }
        const value: unknown = Reflect.get(target, key);
        // A method of the view, called with the view as `this`.
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    return make(node, proxy, ...rest);
  };
  pmView.setProps({
    // Keeps the caret's line above the 24px fade at the bottom.
    scrollMargin: { bottom: 24, left: 5, right: 5, top: 5 },
    scrollThreshold: { bottom: 24, left: 0, right: 0, top: 0 },
    nodeViews: { ...pmView.props.nodeViews, list_item: listItem },
  });
}
