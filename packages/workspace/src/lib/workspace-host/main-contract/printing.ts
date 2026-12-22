import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYetGroup } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** Printing: the rows main serves the host, by their place in the config (S8-person-printing). */
export const printingRows = rowTable<WorkspaceConfig>()({});

/** Printing, as the host reaches them through main (S8-person-printing). */
export function printingFromMain(
  _main: FromMain,
): Pick<WorkspaceInput, "printing"> {
  return {
    printing: notServedYetGroup("printing"),
  };
}
