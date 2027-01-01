import { pdfPageOf } from "@/shared/computer-href";
import { fileUrlOf, hostPathOfFileUrl } from "@/shared/file-url";
import { instrumentAddressOf } from "@/shared/instrument-screens";
import { copiedLinkOf } from "@/shared/link-menu";
import {
  appAddressOfOpenPageLink,
  fileLinkOf,
  instrumentLinkOf,
  onlyFileOfFilesLink,
} from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { windowApi } from "@/shared/window-api";

/**
 * Something in the app that a click can open, named the way the surface
 * drawing it already knows it.
 *
 * The one vocabulary every openable thing is described in, so the question
 * "what happens when this is clicked" has one answer rather than one per
 * component. A link in a reply, a file card under it, a row in Recent files, a
 * door on the new tab page and a task card are all one of these, and the
 * gestures over them are bound once against this rather than written again on
 * each `<button>`.
 */
export type OpenTarget =
  /** A screen of the app, by the route that shows it. */
  | { href: string; kind: "screen" }
  /** A web page. */
  | { kind: "page"; url: string }
  /** A file or a folder, by the path the conversation reaches it through. A trailing slash names a folder. */
  | {
      /**
       * The chat the path was kept by, when the surface drawing it knows:
       * "Copy Path" then copies where the file is on this computer, read
       * against that chat, rather than the chat's own spelling of it
       * (`workspace:/Notes/plan.md`, `attachments/cat.png`).
       */
      chatId?: ChatId;
      kind: "path";
      path: string;
      /** The place in a page's file a link named, its query and fragment (`?frame=2`). */
      place?: string;
    };

/**
 * What "copy" puts on the clipboard for a target, and what the row is called.
 *
 * A screen copies as the app's own address for the thing on it, which is the
 * same address a reply links it by, so a chat, a task or a built-in page
 * (`instrument://screen/chats`, `instrument://settings/providers`) can be
 * pasted anywhere a link can and comes back here. A screen no address names
 * copies as nothing. A mail link copies as its address alone
 * (`copiedLinkOf`).
 */
export function copyableOf(target: OpenTarget):
  | undefined
  | {
      label: string;
      value: string;
    } {
  if (target.kind === "page") {
    return { label: "Copy Link", value: copiedLinkOf(target.url) };
  }
  if (target.kind === "path") {
    return { label: "Copy Path", value: target.path };
  }
  const url = instrumentAddressOf(target.href);
  return url ? { label: "Copy Link", value: url } : undefined;
}

/** Whether a page is one the app can show, as opposed to one the OS resolves to some other program. */
export function isWebPage(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/**
 * What a link written in a document names, read from its `href` as written:
 * a screen for an address into the app, a path for a file (an `instrument://file/`
 * address, an `instrument://files?path=` address naming one path, a `file:` URL, or, given the document's `folder`, a path relative
 * to it), with the place in its page an app address names or the page of a PDF any link to one does, and a page for anything else. Undefined for no address and for a
 * place in the document itself, which the surface showing it scrolls to.
 */
export function openTargetOfHref(
  href: string,
  folder?: string,
): OpenTarget | undefined {
  if (!href || href.startsWith("#")) {
    return undefined;
  }
  const link = instrumentLinkOf(appAddressOfOpenPageLink(href) ?? href);
  if (link) {
    return { href: link.href, kind: "screen" };
  }
  const file =
    fileLinkOf(href) ?? onlyFileOfFilesLink(href, windowApi()?.homeDir);
  if (file !== undefined) {
    return { kind: "path", ...file };
  }
  const path = hostPathOfHref(href, folder);
  if (path === undefined) {
    return { kind: "page", url: href };
  }
  const place = /#.*$/.exec(href)?.[0];
  return {
    kind: "path",
    path,
    ...(place !== undefined && pdfPageOf(path, place) !== undefined
      ? { place }
      : {}),
  };
}

/**
 * The path on this computer a `file:` URL names, or, given a folder, a link
 * relative to it, as any Markdown app reads one.
 */
function hostPathOfHref(href: string, folder?: string): string | undefined {
  if (href.startsWith("//")) {
    return undefined;
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  // A Windows path's drive letter reads as a scheme of one letter.
  const relative = !scheme || scheme.length === 1;
  if (scheme !== "file" && !(relative && folder !== undefined)) {
    return undefined;
  }
  if (scheme === "file") {
    return hostPathOfFileUrl(href);
  }
  try {
    return hostPathOfFileUrl(new URL(href, `${fileUrlOf(folder ?? "")}/`).href);
  } catch {
    return undefined;
  }
}
