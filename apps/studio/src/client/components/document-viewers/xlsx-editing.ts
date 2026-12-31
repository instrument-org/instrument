import { type XlsxViewerController } from "@extend-ai/react-xlsx";

import { withWholeReferences } from "./xlsx-formulas";

/** The library's controller for a workbook open to edit, with the edits it doesn't make as Excel does made here. */
export function editingController(
  library: XlsxViewerController,
): XlsxViewerController {
  return {
    ...library,
    getCellFormula: (cell) => withWholeReferences(library.getCellFormula(cell)),
  };
}
