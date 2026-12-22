import { createContext } from "react";

/**
 * The clips the transcript draws itself in the turn a reply is part of, by
 * the paths the reply was given for them, so its files fence draws no second
 * copy.
 */
export const ClipsDrawnContext = createContext<readonly string[]>([]);
