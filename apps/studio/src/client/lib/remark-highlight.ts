import { splice } from "micromark-util-chunked";
import { classifyCharacter } from "micromark-util-classify-character";
import { resolveAll } from "micromark-util-resolve-all";
import {
  type Code,
  type Effects,
  type Event,
  type Extension,
  type Resolver,
  type State,
  type Token,
  type TokenizeContext,
} from "micromark-util-types";
import { type Highlight } from "mdast";
import { type Data, type Processor } from "unified";

/**
 * Reads Obsidian's highlight, `==words==`, as a `highlight` node, drawn as
 * `<mark>`, and writes one back the same way. Its words are read as any
 * other text is, so `==**bold** [link](a.md)==` keeps both.
 *
 * Built as GFM's strikethrough is (`micromark-extension-gfm-strikethrough`),
 * with a run of exactly two `=` on each side: one that can open and one that
 * can close, by the same rule as `*` and `~` (a run before a space never
 * opens, one after a space never closes), so `a == b` and `===` stay text.
 */
export function remarkHighlight(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
  (data.toMarkdownExtensions ??= []).push(toMarkdown);
}

declare module "micromark-util-types" {
  interface TokenTypeMap {
    highlight: "highlight";
    highlightSequence: "highlightSequence";
    highlightSequenceTemporary: "highlightSequenceTemporary";
    highlightText: "highlightText";
  }
  interface Token {
    _highlightOpen?: boolean;
    _highlightClose?: boolean;
  }
}

declare module "mdast" {
  interface Highlight extends Parent {
    children: PhrasingContent[];
    type: "highlight";
  }
  interface PhrasingContentMap {
    highlight: Highlight;
  }
  interface RootContentMap {
    highlight: Highlight;
  }
}

const EQUALS = 61;
/** `classifyCharacter`'s answer for punctuation, which a run can open after and close before. */
const PUNCTUATION = 2;

const resolveAllHighlight: Resolver = (events, context) => {
  let index = -1;
  while (++index < events.length) {
    const close = events[index];
    if (
      close?.[0] !== "enter" ||
      close[1].type !== "highlightSequenceTemporary" ||
      !close[1]._highlightClose
    ) {
      continue;
    }
    let open = index;
    while (open--) {
      const opener = events[open];
      if (
        opener?.[0] !== "exit" ||
        opener[1].type !== "highlightSequenceTemporary" ||
        !opener[1]._highlightOpen
      ) {
        continue;
      }
      close[1].type = "highlightSequence";
      opener[1].type = "highlightSequence";
      const highlight: Token = {
        end: { ...close[1].end },
        start: { ...opener[1].start },
        type: "highlight",
      };
      const text: Token = {
        end: { ...close[1].start },
        start: { ...opener[1].end },
        type: "highlightText",
      };
      const next: Event[] = [
        ["enter", highlight, context],
        ["enter", opener[1], context],
        ["exit", opener[1], context],
        ["enter", text, context],
      ];
      const insideSpan = context.parser.constructs.insideSpan.null;
      if (insideSpan) {
        splice(
          next,
          next.length,
          0,
          resolveAll(insideSpan, events.slice(open + 1, index), context),
        );
      }
      splice(next, next.length, 0, [
        ["exit", text, context],
        ["enter", close[1], context],
        ["exit", close[1], context],
        ["exit", highlight, context],
      ]);
      splice(events, open - 1, index - open + 3, next);
      index = open + next.length - 2;
      break;
    }
  }
  for (const [, token] of events) {
    if (token.type === "highlightSequenceTemporary") {
      token.type = "data";
    }
  }
  return events;
};

function tokenizeHighlight(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State,
): State {
  const { events, previous } = this;
  let size = 0;
  const more = (code: Code): State | undefined => {
    if (code === EQUALS) {
      if (size > 1) {
        return nok(code);
      }
      effects.consume(code);
      size++;
      return more;
    }
    if (size < 2) {
      return nok(code);
    }
    const token = effects.exit("highlightSequenceTemporary");
    const before = classifyCharacter(previous);
    const after = classifyCharacter(code);
    token._highlightOpen = !after || (after === PUNCTUATION && Boolean(before));
    token._highlightClose =
      !before || (before === PUNCTUATION && Boolean(after));
    return ok(code);
  };
  return (code) => {
    // A run of `=` is one run: the second of three is not a run of its own.
    if (previous === EQUALS && events.at(-1)?.[1].type !== "characterEscape") {
      return nok(code);
    }
    effects.enter("highlightSequenceTemporary");
    return more(code);
  };
}

const construct = {
  name: "highlight",
  resolveAll: resolveAllHighlight,
  tokenize: tokenizeHighlight,
};

const syntax: Extension = {
  attentionMarkers: { null: [EQUALS] },
  insideSpan: { null: [construct] },
  text: { [EQUALS]: construct },
};

type FromMarkdownExtension = Exclude<
  NonNullable<Data["fromMarkdownExtensions"]>[number],
  unknown[]
>;

const fromMarkdown: FromMarkdownExtension = {
  canContainEols: ["highlight"],
  enter: {
    highlight(token) {
      this.enter(
        { children: [], data: { hName: "mark" }, type: "highlight" },
        token,
      );
    },
  },
  exit: {
    highlight(token) {
      this.exit(token);
    },
  },
};

type ToMarkdownExtension = Exclude<
  NonNullable<Data["toMarkdownExtensions"]>[number],
  unknown[]
>;

const toMarkdown: ToMarkdownExtension = {
  handlers: {
    highlight(node: Highlight, _parent, state, info) {
      const tracker = state.createTracker(info);
      const exit = state.enter("emphasis");
      let value = tracker.move("==");
      value += state.containerPhrasing(node, {
        ...tracker.current(),
        after: "=",
        before: value,
      });
      value += tracker.move("==");
      exit();
      return value;
    },
  },
};
