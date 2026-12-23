import {
  AIProviderIcon,
  readsInColor,
} from "@/client/components/ai-provider-icon";
import { BrandMark } from "@/client/components/brand-mark";
import { LeadTile } from "@/client/components/toast-leads";
import { useScreenTheme } from "@/client/lib/favicon-url";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";

/** The app itself. */
export function InstrumentLead() {
  return <BrandMark className="size-9" />;
}

/** An AI provider's logo; Instrument's is the app icon. A toast's glass is the other theme's shade. */
export function ProviderLead({ type }: { type: AIProviderType }) {
  const theme = useScreenTheme();
  if (type === OUR_MODELS.providerType) {
    return <InstrumentLead />;
  }
  return (
    <LeadTile className="bg-(--toast-plate) text-(--toast-fg)">
      <AIProviderIcon
        className="size-5.5"
        colored={readsInColor(type, theme === "dark" ? "light" : "dark")}
        type={type}
      />
    </LeadTile>
  );
}
