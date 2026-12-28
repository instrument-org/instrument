import { type DebugStateEntry } from "./types";

/**
 * The states this page draws, each reached at its `?state=`: every surface
 * whose words or buttons follow how the trial starts.
 */
export const trialStates = [
  { id: "setup-outcome", label: "Setup outcome" },
  { id: "settings-plan", label: "Plan in Settings" },
  { id: "model-picker", label: "Model picker" },
  { id: "chat-note", label: "Chat note" },
  { id: "chat-note-trial-ending", label: "Note before a trial ends" },
  { id: "chat-note-refused", label: "Note after a refused turn" },
  { id: "image-card", label: "Card for a refused image" },
  { id: "image-card-signed-out", label: "Image card, signed out" },
  { id: "add-provider", label: "Add a provider" },
  { id: "log-in-free-account", label: "Free account sign-in" },
  { id: "signed-in", label: "Signed in with no AI" },
] as const satisfies readonly DebugStateEntry[];
