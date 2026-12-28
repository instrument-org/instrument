import { type PersonChoice } from "../../../types";
import { type PreferenceReads } from "../../settings/preference-reads";

/** A Developer flag the workspace asks about (`isFeatureOn`). */
type Feature = Parameters<NonNullable<PreferenceReads["isFeatureOn"]>>[0];

/**
 * The person's settings and the app's Developer flags as the host reads
 * them synchronously: each answer of `isFeatureOn`, `may*` and
 * `programsWithoutSandbox`, as main gives it now.
 */
export interface PreferencesState {
  preferences: {
    /** Each flag the workspace asks about, by name, and whether it is on: a flag added to `isFeatureOn` fails here until it is read. */
    features: Record<Feature, boolean>;
    /** Whether main has the app's settings (`appSettings`), which the host then reaches through main. */
    hasAppSettings: boolean;
    mayAskForRating: boolean;
    mayKeepHistory: PersonChoice;
    mayOfferFeedback: PersonChoice;
    mayShareActions: PersonChoice;
    programsWithoutSandbox: PersonChoice;
    /** The person's languages, for `Accept-Language`. */
    acceptLanguage?: string;
    /** The country of the computer's region setting, where it names one and chats may be told. */
    systemCountry?: string;
  };
}

/**
 * `PreferencesState` read from `preferences` as main or a test has them: a
 * choice of the person's left out was not read.
 */
export function preferencesStateOf(
  preferences: PreferenceReads,
): PreferencesState {
  const acceptLanguage = preferences.acceptLanguage?.();
  const systemCountry = preferences.systemCountry?.();
  return {
    preferences: {
      ...(acceptLanguage === undefined ? {} : { acceptLanguage }),
      ...(systemCountry === undefined ? {} : { systemCountry }),
      features: {
        guides: preferences.isFeatureOn?.("guides") === true,
        other_computers: preferences.isFeatureOn?.("other_computers") === true,
      },
      hasAppSettings: preferences.appSettings !== undefined,
      mayAskForRating: preferences.mayAskForRating(),
      mayKeepHistory: preferences.mayKeepHistory(),
      mayOfferFeedback: preferences.mayOfferFeedback(),
      mayShareActions: preferences.mayShareActions(),
      programsWithoutSandbox:
        preferences.programsWithoutSandbox?.() ?? "not read",
    },
  };
}

/** The settings and flags the host reads synchronously, answered from `state`. */
export function preferencesReads(state: {
  current(): PreferencesState;
}): Required<Omit<PreferenceReads, "appSettings">> {
  const now = () => state.current().preferences;
  return {
    acceptLanguage: () => now().acceptLanguage,
    isFeatureOn: (feature) => now().features[feature],
    mayAskForRating: () => now().mayAskForRating,
    mayKeepHistory: () => now().mayKeepHistory,
    mayOfferFeedback: () => now().mayOfferFeedback,
    mayShareActions: () => now().mayShareActions,
    programsWithoutSandbox: () => now().programsWithoutSandbox,
    systemCountry: () => now().systemCountry,
  };
}
