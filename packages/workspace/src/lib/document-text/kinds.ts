/** Documents whose words are not in their bytes as text, by extension. */
export const DOCUMENT_KINDS = {
  docm: "Word",
  docx: "Word",
  dotm: "Word",
  dotx: "Word",
  epub: "e-book",
  odp: "OpenDocument",
  ods: "OpenDocument",
  odt: "OpenDocument",
  pdf: "PDF",
  potm: "PowerPoint",
  potx: "PowerPoint",
  ppsm: "PowerPoint",
  ppsx: "PowerPoint",
  pptm: "PowerPoint",
  pptx: "PowerPoint",
  xlsm: "Excel",
  xlsx: "Excel",
  xltm: "Excel",
  xltx: "Excel",
} as const;

/** Formats from before 2007, which only LibreOffice reads. */
export const OLDER_KINDS = ["doc", "ppt", "rtf", "xls"] as const;

export const extensionOf = (file: string) =>
  /\.([^./\\]+)$/.exec(file)?.[1]?.toLowerCase() ?? "";

/** The first bytes of the container Office used before 2007, and still wraps a locked file in. */
export const COMPOUND_FILE = 0xd0cf11e0;
