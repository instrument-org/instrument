// Keeps the license and copyright comments of the packages a build bundles.
// The build drops JSDoc (`oneByteOutput` in electron.vite.config.ts), which is
// how many packages write theirs, and one for code a package copied from
// elsewhere can be the only notice of it: THIRD_PARTY_NOTICES.txt has each
// package's own license file. Rolldown keeps a comment that opens with `/*!`.

import { parseSync, type Plugin } from "vite";

const NAMES_A_LICENSE = /copyright|licen[cs]e/i;

/**
 * `code` with each block comment that names a license or copyright opening
 * with `/*!`, and its characters above U+00FF as escapes, since Rolldown
 * escapes none in a comment and one would double the built file's memory.
 */
export function keepLicenseComments(code: string, file: string) {
  let kept = "";
  let at = 0;
  for (const { end, start, type, value } of parseSync(file, code).comments) {
    if (type === "Block" && NAMES_A_LICENSE.test(value)) {
      const text = value
        .replace(/^[*!]/, "")
        .replaceAll(
          /[\u0100-\uffff]/g,
          (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
        );
      kept += `${code.slice(at, start)}/*!${text}*/`;
      at = end;
    }
  }
  return kept + code.slice(at);
}

export function licenseComments(): Plugin {
  return {
    apply: "build",
    name: "license-comments",
    transform: {
      filter: {
        code: NAMES_A_LICENSE,
        id: /\/node_modules\/.*\.[cm]?jsx?(?:\?|$)/,
      },
      // The lines stay where they were, so the source map still fits.
      handler: (code, id) => ({
        code: keepLicenseComments(code, id.replace(/\?.*$/, "")),
        map: null,
      }),
    },
  };
}
