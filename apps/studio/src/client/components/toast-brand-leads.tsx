import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { BrandMark } from "@/client/components/brand-mark";
import { LeadTile } from "@/client/components/toast-leads";
import { useScreenTheme } from "@/client/lib/favicon-url";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";

/** The app itself. */
export function InstrumentLead() {
  return <BrandMark className="size-9" />;
}

/** The providers whose own colors sink into a toast's dark glass, and into its light glass; each is drawn there in one color. */
const SINKS_IN: Record<"dark" | "light", ReadonlySet<AIProviderType>> = {
  dark: new Set(["deepinfra", "fireworks", "z-ai"]),
  light: new Set(["openrouter"]),
};

/** An AI provider's logo; Instrument's is the app icon. */
export function ProviderLead({ type }: { type: AIProviderType }) {
  const theme = useScreenTheme();
  if (type === OUR_MODELS.providerType) {
    return <InstrumentLead />;
  }
  return (
    <LeadTile className="bg-(--toast-plate) text-(--toast-fg)">
      <AIProviderIcon
        className="size-5.5"
        colored={!SINKS_IN[theme === "dark" ? "light" : "dark"].has(type)}
        type={type}
      />
    </LeadTile>
  );
}
