import { type PreferenceReads } from "../../lib/settings/preference-reads";

/** The choices of a person who has turned nothing off, for a workspace with no person behind it: a test's, an eval's, a script's. */
export const PERSON_ALLOWS = {
  mayKeepHistory: () => true,
  mayOfferFeedback: () => true,
  mayShareActions: () => true,
} satisfies PreferenceReads;
