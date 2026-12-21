import { publisher } from "@/electron-main/rpc/publisher";
import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import { type ProcessMetric } from "electron";
import { createBusyPageWatch } from "./busy-page-watch";
import { type GuestRecord, guests } from "./guest-registry";

const watch = createBusyPageWatch();

/** The contents whose pages ran busy as of the last read, by id. */
let busy = new Set<number>();

/** The contents whose page the person chose to keep running, by id, until it loads another document. */
const keptRunning = new Set<number>();

let told = "";

function changed() {
  const now = JSON.stringify(listBusyPages());
  if (now !== told) {
    told = now;
    publisher.publish("browser.busy-pages-changed", null);
  }
}

/** The tab's page a contents draws, or none: a spare, a window never made a tab, or one gone. */
function targetOf(record: GuestRecord): BrowserTargetId | undefined {
  const targetId = record.entry?.targetId;
  if (!targetId || record.entry?.spare || record.contents.isDestroyed()) {
    return undefined;
  }
  return targetId;
}

/** Every tab's page that keeps using a lot of CPU, less those the person chose to keep running. */
export function listBusyPages(): BrowserTargetId[] {
  return [...guests.records()].flatMap((record) => {
    const targetId = targetOf(record);
    return targetId && busy.has(record.id) && !keptRunning.has(record.id)
      ? [targetId]
      : [];
  });
}

/**
 * Takes one read of every process's CPU (`watchProcessCpu`) and marks the
 * pages that ran busy, each matched to its renderer by OS pid. A page asleep
 * has no contents, so it has no process and is never marked; a parked one
 * keeps running and counts.
 */
export function noteBusyPages(metrics: readonly ProcessMetric[], at: number) {
  const pagesOf = new Map<number, number[]>();
  for (const record of guests.records()) {
    if (!targetOf(record)) {
      continue;
    }
    const pid = record.contents.getOSProcessId();
    if (pid > 0) {
      pagesOf.set(pid, [...(pagesOf.get(pid) ?? []), record.id]);
    }
  }
  busy = watch.observe(
    metrics.map((metric) => ({
      cpuSeconds: metric.cpu.cumulativeCPUUsage,
      percent: metric.cpu.percentCPUUsage,
      pid: metric.pid,
    })),
    pagesOf,
    at,
  );
  changed();
}

/** Keep running, from the bar over a busy page: its mark goes until it loads another document. */
export function keepBusyPageRunning(targetId: BrowserTargetId) {
  for (const record of guests.records()) {
    if (targetOf(record) === targetId) {
      keptRunning.add(record.id);
    }
  }
  changed();
}

/** Follows one contents: a new document starts its count over, and the person's Keep running with it. */
export function watchBusyPage(record: GuestRecord) {
  const { contents, id } = record;
  const startOver = () => {
    watch.forget(id);
    busy.delete(id);
    keptRunning.delete(id);
    changed();
  };
  contents.on("did-navigate", startOver);
  contents.once("destroyed", startOver);
}
