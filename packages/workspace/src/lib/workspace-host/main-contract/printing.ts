import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "./rows";

/** Printing: the rows main serves the host, by their place in the config. */
export const printingRows = rowTable<WorkspaceConfig>()({
  printing: { pagePictures: "call", pdfOfPage: "call", printSilently: "call" },
});

/** Printing, as the host reaches it through main: a PDF's bytes cross as they are. */
export function printingFromMain({
  config,
  say,
}: FromMain): Pick<WorkspaceInput, "printing"> {
  return rowsFromMain<WorkspaceConfig, typeof printingRows>(
    printingRows,
    config,
    say,
  );
}
