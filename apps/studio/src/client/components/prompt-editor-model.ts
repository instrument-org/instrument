import {
  type AppMention,
  appMentionToken,
  type ProjectMention,
  projectMentionToken,
  splitAppMentions,
} from "@/client/lib/app-mention";
import { type SkillTextSegment, splitSkillText } from "@/client/lib/skill-text";
import { SKILL_TOKEN_CLASS_NAME } from "@/client/lib/skill-tokens";
import {
  joinLeadingQuotes,
  splitLeadingQuotes,
} from "@/client/lib/leading-quotes";
import { isWebPage } from "@/client/lib/open-target";
import { markdownLinkText, splitMarkdownLinks } from "@/shared/link-text";
import {
  skillMentionLabel,
  type SkillMentionSegment,
  skillMentionToken,
  splitSkillMention,
} from "@instrument-org/shared/skill-mention";
import {
  dictatedToken,
  splitDictatedText,
} from "@instrument-org/shared/dictated-text";
import {
  pastedTextToken,
  splitPastedText,
  utf8ByteLength,
} from "@instrument-org/shared/pasted-text";
import {
  Fragment,
  type Mark,
  type Node as ProseMirrorNode,
  Schema,
} from "prosemirror-model";
import {
  type Command,
  type EditorState,
  TextSelection,
  type Transaction,
} from "prosemirror-state";

export const promptSchema = new Schema({
  nodes: {
    doc: { content: "quote* paragraph+" },
    /** Words of a reply being answered, a card over what is written. */
    quote: {
      atom: true,
      attrs: { words: {} },
      selectable: false,
      toDOM: (node) => ["blockquote", String(node.attrs.words)],
    },
    paragraph: {
      content: "inline*",
      group: "block",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    /**
     * An address or a path written out, shown as one token. Its characters,
     * a path's quotes included, are the node's, so the message and a copy
     * carry them as written; the caret and Backspace take it whole.
     */
    address: {
      atom: true,
      attrs: { text: {} },
      group: "inline",
      inline: true,
      leafText: (node) => String(node.attrs.text),
      selectable: false,
      toDOM: (node) => [
        "span",
        { contenteditable: "false", "data-address-token": "" },
        String(node.attrs.text),
      ],
    },
    /** An app named in the prompt, by its slug, wearing its name. */
    app: {
      atom: true,
      attrs: { name: {}, slug: {} },
      group: "inline",
      inline: true,
      selectable: false,
      toDOM: (node) => [
        "span",
        {
          class: SKILL_TOKEN_CLASS_NAME,
          contenteditable: "false",
          "data-app": String(node.attrs.slug),
        },
        String(node.attrs.name),
      ],
    },
    /** A project named in the prompt, by its id, wearing its name. */
    project: {
      atom: true,
      attrs: { id: {}, name: {} },
      group: "inline",
      inline: true,
      selectable: false,
      toDOM: (node) => [
        "span",
        {
          class: SKILL_TOKEN_CLASS_NAME,
          contenteditable: "false",
          "data-project": String(node.attrs.id),
        },
        String(node.attrs.name),
      ],
    },
    /**
     * A long paste, folded into one token at the caret. Its words are only in
     * the node, never drawn: the node view draws the token alone, so a paste
     * of any length costs the page what a short one does.
     */
    pasted: {
      atom: true,
      attrs: { text: {} },
      group: "inline",
      inline: true,
      leafText: (node) => String(node.attrs.text),
      selectable: false,
      toDOM: () => [
        "span",
        { contenteditable: "false", "data-pasted": "" },
        "Pasted text",
      ],
    },
    skill: {
      atom: true,
      attrs: { name: {} },
      group: "inline",
      inline: true,
      selectable: false,
      toDOM: (node) => {
        const name = String(node.attrs.name);
        return [
          "span",
          {
            class: SKILL_TOKEN_CLASS_NAME,
            contenteditable: "false",
            "data-skill": name,
          },
          skillMentionLabel(name),
        ];
      },
    },
    text: { group: "inline" },
  },
  marks: {
    /**
     * Words the person dictated rather than typed, which the model is told
     * were spoken. It looks like any other text; editing inside it keeps it.
     */
    dictated: {
      inclusive: false,
      parseDOM: [{ tag: "span[data-dictated]" }],
      toDOM: () => ["span", { "data-dictated": "" }, 0],
    },
    /**
     * Words that link to an address, written in the text as a Markdown link
     * (`[words](address)`), which is how the sent message reads them back. An
     * address typed on its own carries no mark: it is drawn as a link where it
     * stands, and stays the characters it is.
     */
    link: {
      attrs: { href: {} },
      inclusive: false,
      toDOM: (mark) => ["span", { "data-href": String(mark.attrs.href) }, 0],
    },
  },
});

/** The address a node links to, when its words carry a link. */
export function linkOfNode(node: ProseMirrorNode): string | undefined {
  const mark = promptSchema.marks.link.isInSet(node.marks);
  return mark ? String(mark.attrs.href) : undefined;
}

/** The words a node quotes, when it is a quote. */
export function quoteOfNode(node: ProseMirrorNode): string | undefined {
  return node.type === promptSchema.nodes.quote
    ? String(node.attrs.words)
    : undefined;
}

const quoteNode = (words: string) => promptSchema.nodes.quote.create({ words });

/** An address or a path as the one token it reads as. */
export const addressNode = (text: string) =>
  promptSchema.nodes.address.create({ text });

/** The characters a node stands for, when it is an address or a path. */
export function addressOfNode(node: ProseMirrorNode): string | undefined {
  return node.type === promptSchema.nodes.address
    ? String(node.attrs.text)
    : undefined;
}

/** The app a node names, when it is an app node. */
export function appOfNode(node: ProseMirrorNode): AppMention | undefined {
  return node.type === promptSchema.nodes.app
    ? { name: String(node.attrs.name), slug: String(node.attrs.slug) }
    : undefined;
}

/** The project a node names, when it is a project node. */
export function projectOfNode(
  node: ProseMirrorNode,
): ProjectMention | undefined {
  return node.type === promptSchema.nodes.project
    ? { id: String(node.attrs.id), name: String(node.attrs.name) }
    : undefined;
}

/**
 * Remove a whole token on a single backspace.
 *
 * A skill, an app or a project is an unselectable atom, so ProseMirror's default
 * backward-delete leaves it in place and the press appears to do nothing.
 * Deleting outright is also what the token reads as: it is one chip, not the
 * characters it renders.
 */
export const deleteTokenBackward: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parentOffset === 0) {
    return false;
  }
  const before = $cursor.nodeBefore;
  // A text node is a leaf too, so the schema's own word for a token is what
  // tells a chip from the character before the caret.
  if (!before?.type.spec.atom) {
    return false;
  }
  dispatch?.(state.tr.delete($cursor.pos - before.nodeSize, $cursor.pos));
  return true;
};

export const deleteTokenForward: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor) {
    return false;
  }
  const after = $cursor.nodeAfter;
  if (!after?.type.spec.atom) {
    return false;
  }
  dispatch?.(state.tr.delete($cursor.pos, $cursor.pos + after.nodeSize));
  return true;
};

export function promptDocFromPastedText(
  value: string,
  skills: {
    aliases: string[];
    id: string;
    qualifiedName: string;
  }[],
) {
  const skillIdsByName = new Map<string, string>();
  for (const skill of skills) {
    for (const name of [...skill.aliases, skill.qualifiedName]) {
      skillIdsByName.set(name, skill.id);
    }
  }

  return promptSchema.nodes.doc.create(
    null,
    paragraphsOf(value, (line) =>
      splitSkillText(line).flatMap(
        (segment: SkillTextSegment): ProseMirrorNode[] => {
          if (segment.type === "text") {
            return markedTextNodes(segment.text);
          }
          const name =
            segment.type === "skill"
              ? segment.name
              : skillIdsByName.get(segment.name);
          return [
            name
              ? promptSchema.nodes.skill.create({ name })
              : promptSchema.text(skillMentionLabel(segment.name)),
          ];
        },
      ),
    ),
  );
}

/**
 * The text as paragraphs: each line's nodes from `lineNodes`, and each paste
 * as one token where it stands, however many lines it has.
 */
function paragraphsOf(
  value: string,
  lineNodes: (line: string) => ProseMirrorNode[],
) {
  const lines: ProseMirrorNode[][] = [[]];
  for (const segment of splitPastedText(value)) {
    if (segment.type === "pasted") {
      lines.at(-1)?.push(pastedNode(segment.text));
      continue;
    }
    segment.text.split("\n").forEach((line, index) => {
      if (index > 0) {
        lines.push([]);
      }
      lines.at(-1)?.push(...lineNodes(line));
    });
  }
  return lines.map((nodes) =>
    promptSchema.nodes.paragraph.create(null, Fragment.from(nodes)),
  );
}

/** A long paste as the one token it reads as. */
export const pastedNode = (text: string) =>
  promptSchema.nodes.pasted.create({ text });

/** The words a node stands for, when it is a paste. */
export function pastedOfNode(node: ProseMirrorNode): string | undefined {
  return node.type === promptSchema.nodes.pasted
    ? String(node.attrs.text)
    : undefined;
}

/** The UTF-8 bytes a document carries as pastes, all of them together. */
export function pastedBytesOf(doc: ProseMirrorNode) {
  let bytes = 0;
  doc.descendants((node) => {
    const pasted = pastedOfNode(node);
    bytes += pasted === undefined ? 0 : utf8ByteLength(pasted);
  });
  return bytes;
}

/** A whole prompt's document: its quotes as cards, then its words. */
export function promptDocFromText(value: string) {
  const { quotes, words } = splitLeadingQuotes(value);
  return promptSchema.nodes.doc.create(null, [
    ...quotes.map(quoteNode),
    ...promptDocFromWords(words).content.content,
  ]);
}

/** Words going in among others, where a quote's marks are only characters. */
export function promptDocFromWords(value: string) {
  return promptSchema.nodes.doc.create(
    null,
    paragraphsOf(value, (line) =>
      splitSkillMention(line).flatMap(
        (segment: SkillMentionSegment): ProseMirrorNode[] =>
          segment.type === "skill"
            ? [promptSchema.nodes.skill.create({ name: segment.name })]
            : markedTextNodes(segment.text),
      ),
    ),
  );
}

/** Where a document's quotes end and its words start. */
function quotesEnd(doc: ProseMirrorNode): number {
  let end = 0;
  doc.forEach((node, offset) => {
    if (quoteOfNode(node) !== undefined) {
      end = offset + node.nodeSize;
    }
  });
  return end;
}

/** Adds `words` as a quote under the ones already there, with the caret after what is written. */
export function appendQuote(state: EditorState, words: string): Transaction {
  const quoted = words
    .trim()
    .replaceAll(/[^\S\n]+$/gm, "")
    .replaceAll(/\n{3,}/g, "\n\n");
  const tr = state.tr.insert(quotesEnd(state.doc), quoteNode(quoted));
  return tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView();
}

/** Backspace before the first word takes out the quote above it. */
export const deleteQuoteBackward: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  const end = quotesEnd(state.doc);
  if (!$cursor || end === 0 || $cursor.pos !== end + 1) {
    return false;
  }
  dispatch?.(state.tr.delete(end - 1, end));
  return true;
};

/**
 * The space dictated words need before them at the end of `doc`: none on an
 * empty last line or after a space, one after anything else, a chip included.
 */
export function dictationLead(doc: ProseMirrorNode): "" | " " {
  const end = doc.lastChild?.lastChild;
  if (!end) {
    return "";
  }
  return end.isText && /\s$/.test(end.text ?? "") ? "" : " ";
}

/**
 * Puts dictated words at the end of the document, after a space on its last
 * line, so several takes in a row read as one run of sentences; into the last
 * line itself when it is empty (an empty box, or one that ends on a fresh
 * line). The words carry the dictated mark and the space before them does
 * not; nothing already written is touched, and the step undoes as one.
 */
export function appendDictated(state: EditorState, text: string): Transaction {
  const [first = "", ...rest] = text.trim().split("\n");
  const { doc } = state;
  const lineEnd = doc.content.size - 1;
  const lead = dictationLead(doc);
  const tr = state.tr.insert(
    lineEnd,
    Fragment.from([
      ...(lead ? [promptSchema.text(lead)] : []),
      ...(first ? textNodes(first, [dictatedMark()]) : []),
    ]),
  );
  if (rest.length > 0) {
    tr.insert(
      tr.doc.content.size,
      rest.map((line) =>
        promptSchema.nodes.paragraph.create(
          null,
          Fragment.from(line ? textNodes(line, [dictatedMark()]) : []),
        ),
      ),
    );
  }
  return tr;
}

export function promptTextFromDoc(doc: ProseMirrorNode) {
  const paragraphs: string[] = [];
  const quotes: string[] = [];
  for (let index = 0; index < doc.childCount; index++) {
    const paragraph = doc.child(index);
    const quote = quoteOfNode(paragraph);
    if (quote !== undefined) {
      quotes.push(quote);
      continue;
    }
    let value = "";
    for (let childIndex = 0; childIndex < paragraph.childCount; childIndex++) {
      const node = paragraph.child(childIndex);
      const href = linkOfNode(node);
      if (href !== undefined) {
        // A link's words can span several nodes (part of them dictated), and
        // are written once, whole, as one Markdown link.
        let label = node.text ?? "";
        while (childIndex + 1 < paragraph.childCount) {
          const next = paragraph.child(childIndex + 1);
          if (linkOfNode(next) !== href) {
            break;
          }
          label += next.text ?? "";
          childIndex++;
        }
        value += markdownLinkText(label, href);
        continue;
      }
      const app = appOfNode(node);
      const project = projectOfNode(node);
      const pasted = pastedOfNode(node);
      const address = addressOfNode(node);
      const text = node.text ?? address ?? "";
      const dictated =
        promptSchema.marks.dictated.isInSet(node.marks) !== undefined;
      value +=
        node.type === promptSchema.nodes.skill
          ? skillMentionToken(String(node.attrs.name))
          : app
            ? appMentionToken(app)
            : project
              ? projectMentionToken(project)
              : pasted !== undefined
                ? pastedTextToken(pasted)
                : dictated && text.trim()
                  ? dictatedToken(text)
                  : text;
    }
    paragraphs.push(value);
  }
  return joinLeadingQuotes(quotes, paragraphs.join("\n"));
}

/** The text of a line as nodes: its apps and projects as tokens, the rest as text with `marks`. */
function textNodes(
  text: string,
  marks: readonly Mark[] = [],
): ProseMirrorNode[] {
  return splitAppMentions(text).map((segment) =>
    segment.type === "app"
      ? promptSchema.nodes.app.create(segment.app)
      : segment.type === "project"
        ? promptSchema.nodes.project.create(segment.project)
        : promptSchema.text(segment.text, marks),
  );
}

/**
 * The text of a line as nodes: its dictated runs carrying the dictated mark,
 * and its Markdown links as their words carrying the link mark.
 */
function markedTextNodes(text: string): ProseMirrorNode[] {
  return splitDictatedText(text).flatMap((segment) => {
    if (!segment.text) {
      return [];
    }
    if (segment.dictated) {
      return textNodes(segment.text, [dictatedMark()]);
    }
    // Only a link to a web page is linked words. One into the app is an
    // app's or a project's chip, or stays the text it is.
    return splitMarkdownLinks(segment.text).flatMap((part) =>
      part.type === "text"
        ? textNodes(part.text)
        : isWebPage(part.href)
          ? [
              promptSchema.text(part.label, [
                promptSchema.marks.link.create({ href: part.href }),
              ]),
            ]
          : textNodes(`[${part.label}](${part.href})`),
    );
  });
}

const dictatedMark = () => promptSchema.marks.dictated.create();
