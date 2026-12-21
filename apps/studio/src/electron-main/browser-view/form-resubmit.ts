import {
  type UploadData,
  type UploadFile,
  type UploadRawData,
  type WebContents,
} from "electron";

import { type BrowserEntry } from "./entry";
import { guests } from "./guest-registry";
import { log } from "./log";
import { type PageDialogs } from "./page-dialogs";
import { siteInLog } from "./private-browsing";

/**
 * A form's request as a guest's main frame sent it, what is needed to send it
 * again: Chromium keeps it on the history entry, out of Electron's reach.
 */
export interface SentForm {
  /** The request's body, or null when it held something that cannot be sent again (a blob). */
  body: (UploadFile | UploadRawData)[] | null;
  contentType: string;
  referrer: string;
  url: string;
}

/** The most of a form's bytes kept to send again; a larger body is not kept. */
const FORM_BYTES_MOST = 1024 * 1024;

/**
 * Notes a guest's main-frame request, from the session's `onBeforeRequest`:
 * its method, which a failed load's event leaves out, and a form's body.
 */
export function noteMainFrameRequest(details: {
  method: string;
  referrer: string;
  resourceType: string;
  uploadData?: UploadData[];
  url: string;
  webContentsId?: number;
}): void {
  if (
    details.resourceType !== "mainFrame" ||
    details.webContentsId === undefined
  ) {
    return;
  }
  const record = guests.get(details.webContentsId);
  if (!record) {
    return;
  }
  record.mainFrameRequest = {
    form:
      details.method === "POST"
        ? {
            body: bodyOf(details.uploadData ?? []),
            contentType: contentTypeOf(details.uploadData ?? []),
            referrer: details.referrer,
            url: details.url,
          }
        : undefined,
    method: details.method,
  };
}

function bodyOf(
  uploadData: UploadData[],
): (UploadFile | UploadRawData)[] | null {
  const body: (UploadFile | UploadRawData)[] = [];
  let bytes = 0;
  for (const part of uploadData) {
    if (part.blobUUID) {
      return null;
    }
    if (part.file) {
      body.push({ filePath: part.file, type: "file" });
    } else {
      bytes += part.bytes.length;
      body.push({ bytes: part.bytes, type: "rawData" });
    }
  }
  return bytes > FORM_BYTES_MOST ? null : body;
}

/**
 * A form's content type, which `onBeforeRequest` leaves out, from its body: a
 * multipart body opens with its boundary, and a form sends anything else
 * URL-encoded (a `text/plain` form, which is rare, is sent again as that).
 */
function contentTypeOf(uploadData: UploadData[]): string {
  const first = uploadData[0]?.bytes;
  const line = first?.subarray(0, 200).toString("latin1").split("\r\n")[0];
  return line?.startsWith("--") && line.length > 2
    ? `multipart/form-data; boundary=${line.slice(2)}`
    : "application/x-www-form-urlencoded";
}

/**
 * Takes the form of the main frame's latest request as the form that made
 * the page it shows, as the page commits or its load fails.
 */
export function notePageForm(webContentsId: number): void {
  const record = guests.get(webContentsId);
  if (record) {
    record.pageForm = record.mainFrameRequest?.form;
  }
}

/** The `Origin` a guest's form sent again goes with, from the session's `onBeforeSendHeaders`. */
export function resentFormOrigin(details: {
  method: string;
  resourceType: string;
  url: string;
  webContentsId?: number;
}): string | undefined {
  if (
    details.resourceType !== "mainFrame" ||
    details.method !== "POST" ||
    details.webContentsId === undefined
  ) {
    return undefined;
  }
  const record = guests.get(details.webContentsId);
  const sending = record?.formResending;
  if (!record || sending?.url !== details.url) {
    return undefined;
  }
  record.formResending = undefined;
  return sending.origin;
}

/**
 * Has a person's Reload of a page a form made ask before sending the form
 * again, as Chrome's Confirm Form Resubmission does, and send it on Send.
 * Electron reloads such a page with Chromium's check for a form on, and
 * leaves the question the check asks unanswered, so the reload otherwise
 * waits for good and does nothing. The page the guest shows came from a form
 * when its main frame's request at commit, or the failed load's, was a
 * `POST`; Chrome asks the same on the entry's form data.
 *
 * A reload an agent asks for is refused (`Page.reload` in
 * `dispatch-command.ts`), and the window's other reloads (a failed load's
 * own, a site's after its settings change) are of pages no form made, so
 * only a person's Reload reaches the question. Its dialog is drawn only over
 * a tab in view.
 */
export function askBeforeSendingFormAgain(
  guest: WebContents,
  entry: BrowserEntry,
  { dialogs }: { dialogs: PageDialogs },
) {
  const reload = guest.reload.bind(guest);
  const reloadIgnoringCache = guest.reloadIgnoringCache.bind(guest);
  const askOr = (plain: () => void) => () => {
    const form = guests.get(guest.id)?.pageForm;
    if (!form?.body) {
      plain();
      return;
    }
    if (dialogs.list().some((dialog) => dialog.targetId === entry.targetId)) {
      return;
    }
    dialogs.add(
      {
        kind: "resubmit",
        message: "",
        site: URL.parse(form.url)?.host || form.url,
        targetId: entry.targetId,
      },
      guest.id,
      (answer) => {
        if (answer.accept && !guest.isDestroyed()) {
          sendFormAgain(guest, form);
        }
      },
    );
  };
  guest.reload = askOr(reload);
  guest.reloadIgnoringCache = askOr(reloadIgnoringCache);
}

/**
 * Loads a form's address with its body, in the place of the entry it made,
 * as a reload would: the entry the load leaves behind is taken out once the
 * page commits.
 */
function sendFormAgain(guest: WebContents, form: SentForm) {
  if (!form.body) {
    return;
  }
  const replacing = guest.navigationHistory.getActiveIndex();
  const origin = URL.parse(form.referrer)?.origin;
  const record = guests.get(guest.id);
  if (origin && record) {
    record.formResending = { origin, url: form.url };
  }
  const onCommit = (
    _event: unknown,
    _url: string,
    httpResponseCode: number,
  ) => {
    guest.off("did-fail-load", onFail);
    const history = guest.navigationHistory;
    if (history.getActiveIndex() === replacing + 1) {
      history.removeEntryAtIndex(replacing);
    }
    log.info(
      `form sent again host=${siteInLog(guest, URL.parse(form.url)?.host ?? "unknown")} status=${httpResponseCode}`,
    );
  };
  const onFail = () => {
    guest.off("did-navigate", onCommit);
  };
  guest.once("did-navigate", onCommit);
  guest.once("did-fail-load", onFail);
  guest
    .loadURL(form.url, {
      extraHeaders: `Content-Type: ${form.contentType}\n`,
      httpReferrer: form.referrer,
      postData: form.body,
    })
    .catch(() => {
      // A form that does not load again shows the tab's failure notice.
    });
}
