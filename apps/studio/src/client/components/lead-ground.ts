import { createContext } from "react";

/**
 * What the picture of a thing stands on, in `toast-leads.tsx` and
 * `toast-brand-leads.tsx`: a toast's glass, the other theme's shade, at 36px,
 * or a dialog, beside its title, at 48px. A dialog's header sets it, so both
 * draw one picture for one thing.
 */
export type LeadGround = "dialog" | "toast";

export const LeadGroundContext = createContext<LeadGround>("toast");
