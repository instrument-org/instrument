import { diagnosticsDirOf } from "@/electron-main/lib/diagnostics-dir";
import { publisher } from "@/electron-main/rpc/publisher";
import { PendingProblemSchema } from "@/shared/problem-reports";
import { app } from "electron";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

/**
 * The crashes and hangs from earlier sessions, and windows that crashed,
 * waiting in Help until they're sent or dismissed, on this computer
 * whichever workspace is open.
 * They outlive a quit before anyone looked.
 */
const ProblemsStoreSchema = z.object({
  // Each read on its own, so one a newer build wrote doesn't take the rest.
  pending: z
    .array(z.unknown())
    .default([])
    .transform((entries) =>
      entries.flatMap((entry) => {
        const parsed = PendingProblemSchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
});

export const getProblemsStore = defineStore(
  () => ({
    // The userData root, which electron-store picks itself inside
    // Electron, or the instance's own diagnostics folder; named so the
    // store also opens where Electron isn't running.
    cwd: diagnosticsDirOf(app),
    name: "pending-problems",
    schema: ProblemsStoreSchema,
  }),
  (store) => {
    store.onDidAnyChange(() => {
      publisher.publish("problems.updated", null);
    });
  },
);
