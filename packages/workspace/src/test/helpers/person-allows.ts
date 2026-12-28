import { type PreferenceReads } from "../../lib/settings/preference-reads";

/** The choices of a person who has turned nothing off, for a workspace with no person behind it: a test's, an eval's, a script's. */
export const PERSON_ALLOWS = {
  mayKeepHistory: () => true,
  mayOfferFeedback: () => true,
  mayShareActions: () => true,
} satisfies PreferenceReads;

/** The choices of a person none of whose choices were read, which allow nothing. */
export const PERSON_NOT_READ = {
  mayKeepHistory: () => "not read",
  mayOfferFeedback: () => "not read",
  mayShareActions: () => "not read",
} satisfies PreferenceReads;
