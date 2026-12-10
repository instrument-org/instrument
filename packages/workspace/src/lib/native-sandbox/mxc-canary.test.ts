import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { type Fault, mxcVerdict, runMxcCanary } from "./mxc-canary";
import { mxcCanaryLaunch, type NativeReach, wrapNativeCommand } from "./index";

/**
 * The canary against the real launcher, on Windows only, where
 * INSTRUMENT_TEST_MXC_EXEC names `wxc-exec.exe`. Run it in the interactive
 * session: over a bare SSH command every program importing USER32 fails to
 * start whatever the policy says, which reads as the canary failing.
 */
const exec = process.env.INSTRUMENT_TEST_MXC_EXEC;

describe.runIf(process.platform === "win32" && exec)(
  "the MXC canary on this machine",
  () => {
    const launcher = exec ?? "";
    const reach: NativeReach = {
      readOnly: [],
      readWrite: [],
      rules: {
        home: process.env.USERPROFILE ?? "",
        rules: [],
        dangerouslyAllowEveryFolder: false,
      },
    };

    afterEach(() => {
      delete process.env.INSTRUMENT_MXC;
      delete process.env.INSTRUMENT_MXC_CANARY_FAULT;
    });

    it("passes all three conditions", () => {
      expect(runMxcCanary(launcher, mxcCanaryLaunch(launcher))).toEqual({
        kind: "works",
      });
    });

    it.each<[Fault, string]>([
      ["grant", "a granted file did not read"],
      ["realpath", "drive-letter path"],
      ["refuse", "a closed folder could be read"],
    ])("fails when %s is forced to fail", (fault, reason) => {
      const verdict = runMxcCanary(launcher, mxcCanaryLaunch(launcher), fault);
      expect(verdict.kind).toBe("fails");
      expect(verdict.kind === "fails" && verdict.reason).toContain(reason);
    });

    it("holds native commands once the canary passed", () => {
      expect(wrapNativeCommand("cmd.exe", ["/c", "exit"], reach).kind).toBe(
        "mxc",
      );
    });

    it("runs native commands unwrapped with INSTRUMENT_MXC=0", () => {
      process.env.INSTRUMENT_MXC = "0";
      expect(wrapNativeCommand("cmd.exe", ["/c", "exit"], reach).kind).toBe(
        "unwrapped",
      );
    });

    it.each<Fault>(["grant", "realpath", "refuse"])(
      "runs native commands unwrapped when %s fails",
      (fault) => {
        process.env.INSTRUMENT_MXC_CANARY_FAULT = fault;
        const spawned = wrapNativeCommand("cmd.exe", ["/c", "exit"], reach);
        expect(spawned).toEqual({
          args: ["/c", "exit"],
          file: "cmd.exe",
          kind: "unwrapped",
          unheld: reach,
        });
      },
    );
  },
);

describe.skipIf(process.platform === "win32")(
  "the canary's kept verdict",
  () => {
    it("holds when an app update installs the same launcher anew", () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "mxc-verdict-"));
      const config = getWorkspaceConfig();
      setWorkspaceConfig({
        ...config,
        runtimeDir: AbsolutePathSchema.parse(path.join(root, "runtime")),
      });
      try {
        // A launcher whose probe counts its runs and passes, so the canary
        // goes on to its program, whose answer fails (no drive letter here):
        // a verdict that is kept.
        const launcher = path.join(root, "wxc-exec.exe");
        const runs = path.join(root, "runs");
        writeFileSync(
          launcher,
          `#!/bin/sh\necho run >> "${runs}"\necho '{"tier":"base-container","needsDaclAugmentation":false}'\n`,
        );
        chmodSync(launcher, 0o755);
        writeFileSync(path.join(root, ".version"), "0.4.0 x64 0123456789ab\n");
        const launch = (_reach: unknown, file: string, args: string[]) => ({
          args,
          file,
        });
        expect(mxcVerdict(launcher, launch).kind).toBe("fails");
        utimesSync(launcher, new Date(), new Date(Date.now() + 60_000));
        expect(mxcVerdict(launcher, launch).kind).toBe("fails");
        expect(readFileSync(runs, "utf8").trim().split("\n")).toHaveLength(1);
      } finally {
        setWorkspaceConfig(config);
        rmSync(root, { force: true, recursive: true });
      }
    });
  },
);
