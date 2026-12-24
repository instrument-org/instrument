import {
  AIProviderIcon,
  readsInColor,
} from "@/client/components/ai-provider-icon";
import { BrandMark } from "@/client/components/brand-mark";
import { LeadGroundContext } from "@/client/components/lead-ground";
import { LeadTile } from "@/client/components/toast-leads";
import { useScreenTheme } from "@/client/lib/favicon-url";
import { cn } from "@/client/lib/utils";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";
import { use } from "react";

/** The app itself. */
export function InstrumentLead() {
  const isInDialog = use(LeadGroundContext) === "dialog";
  return <BrandMark className={isInDialog ? "size-12" : "size-9"} />;
}

/** An AI provider's logo; Instrument's is the app icon. */
export function ProviderLead({ type }: { type: AIProviderType }) {
  const theme = useScreenTheme();
  const isInDialog = use(LeadGroundContext) === "dialog";
  // A toast is the theme's inverse, and a dialog its own shade.
  const shade = isInDialog ? theme : theme === "dark" ? "light" : "dark";
  if (type === OUR_MODELS.providerType) {
    return <InstrumentLead />;
  }
  return (
    <LeadTile
      className={cn("text-foreground", !isInDialog && "bg-(--toast-plate)")}
    >
      <AIProviderIcon
        className={isInDialog ? "size-7" : "size-5.5"}
        colored={readsInColor(type, shade)}
        type={type}
      />
    </LeadTile>
  );
}
