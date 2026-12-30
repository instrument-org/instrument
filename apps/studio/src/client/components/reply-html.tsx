import { cleanHtml, MARKDOWN_COPY_MARK } from "@/client/lib/clean-html";
import { shownName } from "@instrument-org/shared";
import {
  AGENT_CHART_LANGUAGE,
  AGENT_FILES_LANGUAGE,
  AGENT_MESSAGE_LANGUAGE,
  AGENT_NUMBERS_LANGUAGE,
  AGENT_DECIDE_LANGUAGE,
  AGENT_OPTIONS_LANGUAGE,
  AGENT_PALETTE_LANGUAGE,
  AGENT_TIMELINE_LANGUAGE,
  parseDecide,
  parseFilesBlock,
  messageStretches,
  parseMessage,
  parseTimeline,
} from "@instrument-org/workspace/client";
import { createContext, type ReactNode, useContext } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import ReactMarkdown, { type Components, type Options } from "react-markdown";

import { readFence, readReply } from "./markdown";
import { type ReplyBlockName } from "./reply-blocks/names";
import { readBlockHeader } from "./reply-blocks/parse-body";
import { copiedChart, parseChart } from "./reply-blocks/parse-chart";
import { parseTimelineGroups } from "./reply-blocks/parse-timeline-groups";
import { ReplyBlockquote } from "./reply-blocks/reply-blockquote";

/**
 * A reply as formatted text for the clipboard, in the receiving app's own
 * colors: its Markdown as the chat reads it, with each of the app's own blocks
 * as the words in it.
 */
export async function replyHtml(written: string): Promise<string> {
  const { markdown, ...plugins } = await readReply(written);
  // A document of its own, where a picture's address loads nothing.
  const page = document.implementation.createHTMLDocument("");
  const root = createRoot(page.body);
  flushSync(() => {
    root.render(
      <PluginsContext value={plugins}>
        <Words markdown={markdown} />
      </PluginsContext>,
    );
  });
  const html = cleanHtml(page.body);
  root.unmount();
  return `<div ${MARKDOWN_COPY_MARK}="">${html}</div>`;
}

const PluginsContext = createContext<
  Pick<Options, "rehypePlugins" | "remarkPlugins">
>({});

function Words({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown {...useContext(PluginsContext)} components={COMPONENTS}>
      {markdown}
    </ReactMarkdown>
  );
}

const COMPONENTS: Components = {
  blockquote: ReplyBlockquote,
  img: ({ alt, src }) =>
    /^https?:/i.test(src ?? "") ? <img alt={alt} src={src} /> : alt,
  pre: ({ children, node }) => {
    const fence = readFence(node);
    const block = BLOCKS.get(fence?.language ?? "");
    return fence && block ? block(fence.code) : <pre>{children}</pre>;
  },
};

/** The lines of a block that is one thing per line, as a list. */
const asList = (lines: string[]) => (
  <Words
    markdown={lines
      .filter((line) => line.trim() !== "")
      .map((line) => `- ${line.trim().replace(/^[-*+]\s+/, "")}`)
      .join("\n")}
  />
);

/** What each of the app's own blocks is copied as. */
const BLOCKS: ReadonlyMap<string, (code: string) => ReactNode> = new Map(
  Object.entries({
    [AGENT_CHART_LANGUAGE]: (code) => {
      const { body, header } = readBlockHeader(code, "chart");
      const chart = parseChart(body, header);
      return chart ? (
        <>
          <Words markdown={chart.table.before} />
          <figure data-chart={copiedChart(chart)} />
          <Words markdown={chart.table.after} />
        </>
      ) : (
        <Words markdown={body} />
      );
    },
    // By name alone: where a file is means nothing outside this computer.
    [AGENT_FILES_LANGUAGE]: (code) => (
      <ul>
        {parseFilesBlock(code).map((path) => (
          <li key={path}>{shownName(path)}</li>
        ))}
      </ul>
    ),
    [AGENT_MESSAGE_LANGUAGE]: (code) => {
      const { body, subject } = parseMessage(code);
      return (
        <>
          {subject && <p>Subject: {subject}</p>}
          {body.split(/\n{2,}/).map((paragraph, index) => (
            <p key={index}>
              {paragraph.split("\n").map((line, at) => (
                <span key={at}>
                  {at > 0 && <br />}
                  {messageStretches(line).map(({ href, text }, place) =>
                    href === undefined ? (
                      text
                    ) : (
                      // oxlint-disable-next-line studio/no-raw-anchor -- written to the clipboard, never shown in the app
                      <a href={href} key={place}>
                        {text}
                      </a>
                    ),
                  )}
                </span>
              ))}
            </p>
          ))}
        </>
      );
    },
    [AGENT_DECIDE_LANGUAGE]: (code) => {
      const { lines, title } = parseDecide(code);
      return (
        <>
          {title && <Words markdown={`**${title}**`} />}
          {asList(lines.map(({ markdown }) => markdown))}
        </>
      );
    },
    [AGENT_NUMBERS_LANGUAGE]: (code) => asList(code.split("\n")),
    [AGENT_OPTIONS_LANGUAGE]: (code) => {
      const { body, header } = readBlockHeader(code, "options");
      return (
        <>
          <Words markdown={body} />
          {header.pick && <Words markdown={`Pick: ${header.pick}`} />}
        </>
      );
    },
    [AGENT_PALETTE_LANGUAGE]: (code) => asList(code.split("\n")),
    [AGENT_TIMELINE_LANGUAGE]: (code) =>
      parseTimelineGroups(code).map(({ heading, lines }, index) => (
        <div key={index}>
          {heading && <Words markdown={`**${heading}**`} />}
          {asList(
            parseTimeline(lines).map(({ what, when }) =>
              when ? `${when}: ${what}` : what,
            ),
          )}
        </div>
      )),
  } satisfies Record<ReplyBlockName, (code: string) => ReactNode>),
);
