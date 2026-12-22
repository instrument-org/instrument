import { QuotesIcon } from "@phosphor-icons/react/Quotes";

// A quiet quote glyph marks the text as the generation prompt without a
// technical label.
export function PromptText({ prompt }: { prompt: string }) {
  return (
    <div className="flex items-start gap-1.5">
      <QuotesIcon
        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/40"
        weight="fill"
      />
      <p className="text-sm text-muted-foreground">{prompt}</p>
    </div>
  );
}
