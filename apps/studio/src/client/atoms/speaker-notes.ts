import { keptAtom } from "@/client/lib/kept-state";

/** Whether a presentation's speaker notes show under its slides, in every deck that has some. */
export const speakerNotesShownAtom = keptAtom("view", "speaker-notes.v1", true);
