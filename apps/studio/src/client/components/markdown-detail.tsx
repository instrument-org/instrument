import { ArrowsOutSimpleIcon } from "@phosphor-icons/react/ArrowsOutSimple";
import { useSetAtom } from "jotai";
import { useId } from "react";

import { CodeBlockWrapContext } from "./code-block";
import { Markdown } from "./markdown";
import { SessionMarkdown } from "./session-markdown";
import { Button } from "./ui/button";
import { lookAtAtom } from "./window/look-at";
import { LookedAtContent } from "./window/looked-at-content";

/** A card's detail as Markdown, drawn as a reply is. */
export function MarkdownDetail({ markdown }: { markdown: string }) {
  return (
    <CodeBlockWrapContext value={false}>
      <SessionMarkdown markdown={markdown} />
    </CodeBlockWrapContext>
  );
}

/**
 * The button in the corner of a card's detail, which shows it in Quick Look
 * under `title`, with room to read it.
 */
export function OpenDetailButton({
  markdown,
  title,
}: {
  markdown: string;
  title: string;
}) {
  const lookId = useId();
  const setLookAt = useSetAtom(lookAtAtom);
  return (
    <>
      <Button
        aria-label="Open detail"
        className="absolute top-2 right-2 size-7 bg-card ring-1 ring-border/70"
        onClick={() => {
          setLookAt({ content: { id: lookId, title }, kind: "content" });
        }}
        size="icon"
        variant="ghost-muted"
      >
        <ArrowsOutSimpleIcon className="size-3.5" />
      </Button>
      <LookedAtContent id={lookId}>
        <CodeBlockWrapContext value={false}>
          <Markdown markdown={markdown} />
        </CodeBlockWrapContext>
      </LookedAtContent>
    </>
  );
}
