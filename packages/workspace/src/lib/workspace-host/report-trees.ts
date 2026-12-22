import { type MainClient } from "./main-contract";
import { notServedYet } from "./not-served-yet";

/**
 * Tells main each process tree the host starts, and each that settles, so
 * main ends what is left when the run ends (K3-trees).
 */
export const reportTreesToMain: (main: MainClient) => void =
  notServedYet("reportTrees");
