import { InlineLink } from "@/client/components/inline-link";
import { PastedTextChip } from "@/client/components/pasted-text-chip";
import { PathChip } from "@/client/components/path-chip";
import {
  SkillMention,
  useSkillsByName,
} from "@/client/components/skill-mention";
import {
  type ColoredLine,
  useCodeColors,
} from "@/client/lib/message-code-colors";
import { type MessageLine, messageLines } from "@/client/lib/message-lines";
import {
  type MessageTextSegment,
  splitMessageText,
} from "@/client/lib/skill-text";
import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import {
  skillMentionLabel,
  splitSkillMention,
} from "@instrument-org/shared/skill-mention";
import { cn } from "@/client/lib/utils";
import { Fragment, type ReactNode } from "react";

/**
 * A sent message, with skill mentions shown the way the composer showed them.
 *
 * Deliberately not the composer's ProseMirror view: the transcript is a long
 * scrolling list, and it needs to read a token, not edit one. The two share the
 * parse and the token itself instead. Newlines are emitted as text, so the
 * caller's `whitespace-pre-wrap` still governs wrapping. A line the sender
 * quoted (`> `, which is how the composer writes a quote) is set off beside a
 * rule rather than shown with its mark.
 *
 * A `/name` the user typed or pasted past the menu ("use /release to ship")
 * reads as the same reference, so it becomes the same token once the skill list
 * confirms a skill by that name -- unlike the composer's own token, a bare word
 * is only a guess until then. A long paste is the composer's token too, with
 * its words a press away.
 *
 * Lines between backticks are code, set off as the composer sets them off and
 * with every character they were sent with, the backticks included.
 */
export function SkillMentionText({ text }: { text: string }) {
  const written = messageLines(text);
  const lines = written.map(readLine);
  const colors = useCodeColors(
    written.map(({ words }) => words),
    written.map(({ code }) => code),
  );
  // The list is only wanted to resolve and describe the tokens, so leave it
  // unfetched for the many messages that reference no skill at all. A link or a
  // path is not one: it is drawn from itself and asks the workspace nothing.
  const hasReferences = lines
    .flatMap(({ segments }) => segments)
    .some((segment) => segment.type === "skill" || segment.type === "slash");
  const { byName, isSuccess } = useSkillsByName(hasReferences);

  const draw = ({ segments }: ReadLine) =>
    segments.map((segment, segmentIndex) => {
      if (segment.type === "text") {
        return <Fragment key={segmentIndex}>{segment.text}</Fragment>;
      }
      if (segment.type === "pasted") {
        return <PastedTextChip key={segmentIndex} text={segment.text} />;
      }
      if (segment.type === "path") {
        return <PathChip key={segmentIndex} path={segment.path} />;
      }
      if (segment.type === "link") {
        return (
          <InlineLink href={segment.href} key={segmentIndex}>
            {segment.label}
          </InlineLink>
        );
      }
      const summary = byName.get(segment.name);
      // A bare word is only a skill reference if a skill answers to it as a
      // slash command. Anything else -- a nonexistent name, a skill the agent
      // loads on its own, or a name from another tool entirely -- is just text
      // the user wrote, and linking it would invent a claim they never made.
      if (segment.type === "slash" && !summary?.userInvocable) {
        return (
          <Fragment key={segmentIndex}>
            {skillMentionLabel(segment.name)}
          </Fragment>
        );
      }
      return (
        <SkillMention
          key={segmentIndex}
          name={segment.name}
          resolved={isSuccess}
          summary={summary}
        />
      );
    });

  const drawn: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const start = index;
    const line = lines[start];
    if (!line) {
      break;
    }
    index += 1;
    if (line.code) {
      while (lines[index - 1]?.code?.isLast === false) {
        index += 1;
      }
      drawn.push(
        <code
          className="message-code block"
          data-code-first=""
          data-code-last=""
          key={start}
        >
          {lines.slice(start, index).map((each, at) => (
            <Fragment key={at}>
              {at > 0 ? "\n" : null}
              <span
                className={cn(each.code?.isFence && "message-code-fence")}
                data-language={colors[start + at]?.language}
              >
                {colorsWhole(each, colors[start + at]) ?? draw(each)}
              </span>
            </Fragment>
          ))}
        </code>,
      );
      continue;
    }
    if (line.isQuote) {
      drawn.push(
        <span
          className="block min-h-5 border-l-2 border-foreground/25 pl-2.5 text-foreground/70"
          key={start}
        >
          {draw(line)}
        </span>,
      );
      continue;
    }
    // Quoted lines and code are blocks, which break the line on their own.
    const previous = lines[start - 1];
    const breaksLine = previous && !previous.isQuote && !previous.code;
    // A block swallows the line break before it, so an empty line above code
    // needs one of its own to show.
    const isGapAboveCode =
      line.segments.length === 0 && lines[index]?.code !== undefined;
    drawn.push(
      <Fragment key={start}>
        {breaksLine ? "\n" : null}
        {draw(line)}
        {isGapAboveCode ? "\n" : null}
      </Fragment>,
    );
  }
  return drawn;
}

/**
 * A line of code in its colors, when it is all words. One with a skill's or a
 * paste's token in it has none to give, and is shown plain.
 */
function colorsWhole(
  { segments }: ReadLine,
  colors: ColoredLine | undefined,
): ReactNode[] | undefined {
  const [only, ...others] = segments;
  if (!colors || only?.type !== "text" || others.length > 0) {
    return undefined;
  }
  const drawn: ReactNode[] = [];
  let at = 0;
  for (const { classes, from, to } of colors.tokens) {
    drawn.push(
      only.text.slice(at, from),
      <span className={classes} key={from}>
        {only.text.slice(from, to)}
      </span>,
    );
    at = to;
  }
  drawn.push(only.text.slice(at));
  return drawn;
}

interface ReadLine {
  code: MessageLine["code"];
  isQuote: boolean;
  segments: (MessageTextSegment | { text: string; type: "pasted" })[];
}

/** A line with what its words name found in them, which in code is only the composer's own tokens. */
function readLine({ code, segments }: MessageLine): ReadLine {
  const [first] = segments;
  const isQuote =
    !code && first?.type === "text" && /^>(?: |$)/.test(first.text);
  return {
    code,
    isQuote,
    segments: segments.flatMap((segment, index): ReadLine["segments"] => {
      if (segment.type === "pasted") {
        return [{ text: segment.text, type: "pasted" }];
      }
      if (code) {
        return splitSkillMention(stripDictatedMarks(segment.text));
      }
      return splitMessageText(
        isQuote && index === 0 ? segment.text.slice(2) : segment.text,
        window.electron.process.platform,
      );
    }),
  };
}
