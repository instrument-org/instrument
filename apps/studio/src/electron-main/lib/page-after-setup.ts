import { APP_FLAVOR, PAGES_DOMAIN } from "@instrument-org/shared";
import { pageTitle } from "@instrument-org/workspace/page-title";
import { app, nativeImage, net } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

import { publisher } from "@/electron-main/rpc/publisher";
import { getMachineState } from "@/electron-main/stores/machine/state";
import { guideDeclaredIn } from "@/shared/guides";
import { type PageAfterSetup } from "@/shared/setup";

import {
  codeInDiskImages,
  codeInDownloadName,
  codeInSetupLog,
} from "./download-name";
import { logger } from "./electron-logger";
import { fetchHostedPage, hostedPageUrl } from "./hosted-page";
import { isSetupUp, setupStillAsks } from "./setup-state";
import { getWorkspaceRun } from "./workspace-run";

/**
 * The page a person came for, held while setup is up and opened as it
 * finishes: one shared page, which setup's first and last pages show. It
 * comes from the name of the file the app was downloaded as, read once on a
 * computer's first launch, or from a link that arrives during setup.
 *
 * The code in the name only ever picks a page: the website answers with the
 * page's own id and link token, and the app fetches it from its host as it
 * does for a link. Whatever goes wrong on the way, setup is as it is with no
 * page. See `docs/architecture/deep-links.md`.
 */

const log = logger.scope("page-after-setup");

const run = promisify(execFile);

/** How long the system has to say which disk images are mounted. */
const DISK_IMAGES_TIMEOUT_MS = 5000;

/** How long the website has to say what a code stands for. */
const LOOKUP_TIMEOUT_MS = 10_000;

/** How long a page's picture has to arrive; the page is shown without one after. */
const PICTURE_TIMEOUT_MS = 5000;

/** The waits before another try at a page that could not be reached, while setup is up. */
const RETRY_AFTER_MS = [15_000, 60_000, 180_000];

/** How much of the end of Velopack's log is read, which covers many installs. */
const SETUP_LOG_TAIL_BYTES = 64 * 1024;

const PageIdSchema = z.string().regex(/^[a-z2-7]{12}$/);
const PageTokenSchema = z.string().regex(/^[a-z2-7]{16}$/);

/**
 * What the website says a code stands for. The label is the page's host: its
 * id, or words of its title and then its id. A kind this build does not know
 * is no page.
 */
const LookupSchema = z.object({
  kind: z.literal("page"),
  label: z
    .string()
    .regex(/^(?:[a-z0-9-]{1,50}-)?[a-z2-7]{12}$/)
    .transform((label) => label.slice(-12)),
  title: z.string(),
  token: PageTokenSchema,
});

type PageName = { id: string; token: string };

type HeldPage = PageName & { body: Uint8Array; shown: PageAfterSetup };

let held: HeldPage | undefined;
/** A link's page on its way, which the same link again waits for. */
let arriving: undefined | { id: string; page: Promise<HeldPage | undefined> };
let open: ((page: HeldPage) => void) | undefined;

/** The page setup shows and then opens, or null for none. */
export function readPageAfterSetup(): null | PageAfterSetup {
  return held?.shown ?? null;
}

/**
 * Finds the page this computer's setup opens at the end, if any, without
 * anything waiting on it: the one held by the launch before a restart during
 * setup, else the one the download's name leads to. `openPage` puts it up
 * once setup is down.
 */
export function startPageAfterSetup(openPage: (page: HeldPage) => void): void {
  open = openPage;
  if (!setupStillAsks() || !isSetupUp()) {
    if (kept().code !== undefined || kept().page !== undefined) {
      keep({ code: undefined, page: undefined });
    }
    return;
  }
  void find(0).catch((error: unknown) => {
    log.warn("No page to open after setup", error);
  });
}

/**
 * Holds the page a link names until setup is done, in place of opening it
 * then as any link does: true once it is held, or was. False for a link to a
 * second page, and one whose page cannot be had, which are the caller's.
 */
export async function holdPageForSetup({
  id,
  token,
}: PageName): Promise<boolean> {
  if (!setupStillAsks() || !isSetupUp()) {
    return false;
  }
  if (held !== undefined) {
    return held.id === id;
  }
  if (arriving !== undefined) {
    return arriving.id === id && (await arriving.page) !== undefined;
  }
  const page = fetchPage({ id, token });
  arriving = { id, page };
  try {
    const fetched = await page;
    return fetched !== undefined && hold(fetched);
  } finally {
    arriving = undefined;
  }
}

/**
 * Setup moved on or finished: once it is down, the page held opens, and is
 * let go. Setup's window is not told, since its last page still shows the
 * card as it fades out.
 */
export function openPageAfterSetup(): void {
  if (isSetupUp()) {
    return;
  }
  const page = held;
  held = undefined;
  if (kept().code !== undefined || kept().page !== undefined) {
    keep({ code: undefined, page: undefined });
  }
  if (page !== undefined) {
    open?.(page);
  }
}

/** Holds a page while setup is up, unless another already is; whether it is the one held. */
function hold(page: HeldPage): boolean {
  if (held === undefined && isSetupUp()) {
    held = page;
    keep({ code: undefined, page: { id: page.id, token: page.token } });
    publisher.publish("setup.page-updated", null);
  }
  return held?.id === page.id;
}

/** One try at the page, and another later where it could not be reached. */
async function find(tried: number): Promise<void> {
  if (held !== undefined || !isSetupUp()) {
    return;
  }
  const again = () => {
    const wait = RETRY_AFTER_MS[tried];
    if (wait !== undefined) {
      setTimeout(() => {
        void find(tried + 1).catch((error: unknown) => {
          log.warn("No page to open after setup", error);
        });
      }, wait).unref();
    }
  };
  const code = kept().page === undefined ? await codeOfDownload() : undefined;
  if (code !== undefined) {
    const answer = await lookUp(code);
    if (answer === "unreachable") {
      again();
      return;
    }
    keep({ code: undefined, page: answer });
  }
  const name = kept().page;
  if (name === undefined) {
    return;
  }
  const page = await fetchPage(name);
  if (page === undefined) {
    again();
    return;
  }
  hold(page);
}

/**
 * The code in the name the app was downloaded as. Read on a computer's first
 * launch alone, before setup has placed a workspace, and once: kept until the
 * website has answered for it.
 */
async function codeOfDownload(): Promise<string | undefined> {
  const { code, nameRead } = kept();
  const workspace = getWorkspaceRun();
  if (
    nameRead ||
    workspace.kind !== "unplaced" ||
    workspace.lost !== undefined
  ) {
    return code;
  }
  let read: string | undefined;
  try {
    read = await readCode();
  } catch (error) {
    log.info("The download's name could not be read", error);
  }
  keep({ code: read, nameRead: true });
  return read;
}

/**
 * Asks the system what the file was called, never the file: nothing here
 * opens or looks in Downloads or a mounted disk, which macOS asks the person
 * about. A development build has no download, and reads the name it is given.
 */
async function readCode(): Promise<string | undefined> {
  if (!app.isPackaged) {
    return codeInDownloadName(process.env.INSTRUMENT_DOWNLOAD_NAME ?? "");
  }
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Node's platform list, and only the Mac and Windows downloads carry a code in their name
  switch (process.platform) {
    case "darwin": {
      const options = { timeout: DISK_IMAGES_TIMEOUT_MS };
      const { stdout } = await run(
        "/bin/sh",
        [
          "-c",
          "/usr/bin/hdiutil info -plist | /usr/bin/plutil -convert json -o - -",
        ],
        options,
      );
      return codeInDiskImages(stdout, process.execPath);
    }
    case "win32": {
      const local =
        process.env.LOCALAPPDATA ||
        // oxlint-disable-next-line studio/no-os-words -- a Windows path, read on Windows alone
        path.join(os.homedir(), "AppData", "Local");
      return codeInSetupLog(
        await tailOf(path.join(local, "velopack", "velopack.log")),
      );
    }
    default: {
      return undefined;
    }
  }
}

async function tailOf(file: string): Promise<string> {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, SETUP_LOG_TAIL_BYTES);
    const { buffer, bytesRead } = await handle.read(
      Buffer.alloc(length),
      0,
      length,
      size - length,
    );
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The page a code stands for, nothing for a code that stands for none, or that the website could not be asked. */
async function lookUp(
  code: string,
): Promise<"unreachable" | PageName | undefined> {
  const at =
    (APP_FLAVOR.kind === "release"
      ? undefined
      : process.env.INSTRUMENT_DOWNLOAD_LOOKUP) ??
    `https://share.${PAGES_DOMAIN}/downloads`;
  try {
    const response = await net.fetch(`${at}/${code}`, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (response.status === 404) {
      return undefined;
    }
    if (!response.ok) {
      log.info(`The download's code was answered ${response.status}`);
      return "unreachable";
    }
    const answer = LookupSchema.safeParse(await response.json());
    if (!answer.success) {
      log.info("The download's code stands for nothing this build knows");
      return undefined;
    }
    return { id: answer.data.label, token: answer.data.token };
  } catch (error) {
    log.info("The download's code could not be looked up", error);
    return "unreachable";
  }
}

/** The page's bytes and how setup shows it, or nothing when it cannot be had. */
async function fetchPage({
  id,
  token,
}: PageName): Promise<HeldPage | undefined> {
  if (
    !PageIdSchema.safeParse(id).success ||
    !PageTokenSchema.safeParse(token).success
  ) {
    return undefined;
  }
  const [fetched, picture] = await Promise.all([
    fetchHostedPage(id, { token }),
    fetchPicture({ id, token }),
  ]);
  if ("failed" in fetched) {
    log.info(`${id}.${PAGES_DOMAIN} ${fetched.failed}`);
    return undefined;
  }
  const html = new TextDecoder().decode(fetched.body);
  const isGuide = guideDeclaredIn(html) !== null;
  // Its HTML parser stays out of the app's startup.
  const { guideStepsIn, guideTitleIn } =
    await import("../browser-view/guide-steps");
  return {
    body: fetched.body,
    id,
    shown: {
      guide: isGuide ? { steps: guideStepsIn(html).length } : null,
      picture,
      title:
        (isGuide ? guideTitleIn(html) : pageTitle(html)) ??
        `${id}.${PAGES_DOMAIN}`,
    },
    token,
  };
}

/** The part of a page's link preview that is the page itself, beside its title. */
const PAGE_IN_PREVIEW = { height: 533, width: 799, x: 37, y: 38 };

/** The width the picture is kept at, for a card that shows it at half that. */
const PICTURE_WIDTH = 240;

/** A small picture of the page, from the preview its host draws for links to it. */
async function fetchPicture({ id, token }: PageName): Promise<null | string> {
  try {
    const response = await net.fetch(`${hostedPageUrl(id, token)}preview.png`, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const preview = nativeImage.createFromBuffer(
      Buffer.from(await response.arrayBuffer()),
    );
    const { height, width } = preview.getSize();
    if (width !== 1200 || height !== 630) {
      return null;
    }
    return preview
      .crop(PAGE_IN_PREVIEW)
      .resize({ quality: "best", width: PICTURE_WIDTH })
      .toDataURL();
  } catch {
    return null;
  }
}

function kept() {
  return getMachineState().get("pageAfterSetup") ?? {};
}

function keep(change: {
  code?: string | undefined;
  nameRead?: boolean;
  page?: PageName | undefined;
}) {
  getMachineState().set("pageAfterSetup", { ...kept(), ...change });
}
