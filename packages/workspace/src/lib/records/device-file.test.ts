import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEVICE_FILE_NAME,
  formFromBatteryCount,
  formFromPmset,
  formFromPowerSupplies,
  whenWorkspaceHasOtherDevice,
  whenWorkspaceHasPhone,
  workspaceHasOtherDevice,
  workspaceHasPhone,
  writeDeviceFile,
} from "./device-file";
import { DeviceIdSchema } from "./device-id";

const device = DeviceIdSchema.parse("dev_7Q2M4K9X");

let devicesDir: string;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

const file = () => path.join(devicesDir, device, DEVICE_FILE_NAME);
const read = () => JSON.parse(fs.readFileSync(file(), "utf8")) as unknown;

const day = 24 * 60 * 60 * 1000;
const launch = new Date("2026-11-26T12:00:00.000Z");
const later = (days: number) => new Date(launch.getTime() + days * day);

describe("writeDeviceFile", () => {
  it("names the computer in the device's own folder, and when it ran", async () => {
    await writeDeviceFile({
      device,
      devicesDir,
      file: { name: "Studio", platform: "darwin" },
      now: launch,
    });

    expect(read()).toEqual({
      name: "Studio",
      platform: "darwin",
      seenAt: "2026-11-26T12:00:00.000Z",
    });
  });

  it("leaves the file alone when nothing it says changed within a week", async () => {
    await writeDeviceFile({
      device,
      devicesDir,
      file: { name: "Studio", platform: "darwin" },
      now: launch,
    });
    fs.utimesSync(file(), new Date(0), new Date(0));

    await writeDeviceFile({
      device,
      devicesDir,
      file: { name: "Studio", platform: "darwin" },
      now: later(6),
    });

    expect(fs.statSync(file()).mtimeMs).toBe(0);

    await writeDeviceFile({
      device,
      devicesDir,
      file: { name: "Studio", platform: "darwin" },
      now: later(8),
    });

    expect(read()).toMatchObject({ seenAt: later(8).toISOString() });
  });

  // A person a service vouches for is written by that service, and a rename
  // of the computer keeps it.
  it("carries forward what this build does not write", async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(
      file(),
      JSON.stringify({
        name: "Studio",
        person: { id: "u1", issuer: "example.com", name: "Sam" },
        platform: "darwin",
      }),
    );

    await writeDeviceFile({
      device,
      devicesDir,
      file: { name: "Sam's Studio", platform: "darwin" },
      now: launch,
    });

    expect(read()).toEqual({
      name: "Sam's Studio",
      person: { id: "u1", issuer: "example.com", name: "Sam" },
      platform: "darwin",
      seenAt: launch.toISOString(),
    });
  });
});

describe("writeDeviceFile's hardware", () => {
  it("adds it to a file written before it within the week, and keeps it through a launch with none", async () => {
    const studio = { name: "Studio", platform: "darwin" };
    await writeDeviceFile({ device, devicesDir, file: studio, now: launch });
    await writeDeviceFile({
      device,
      devicesDir,
      file: { ...studio, hardware: "hw-1" },
      now: later(1),
    });
    expect(read()).toMatchObject({ hardware: "hw-1" });

    await writeDeviceFile({
      device,
      devicesDir,
      // As the launch passes what the machine's state has: nothing.
      file: { ...studio, hardware: undefined },
      now: later(9),
    });
    expect(read()).toMatchObject({
      hardware: "hw-1",
      seenAt: later(9).toISOString(),
    });
  });
});

describe("writeDeviceFile's form", () => {
  it("writes the form, and keeps it through a launch that could not read one", async () => {
    await writeDeviceFile({
      device,
      devicesDir,
      file: { form: "laptop", name: "Studio", platform: "darwin" },
      now: launch,
    });
    expect(read()).toMatchObject({ form: "laptop" });

    await writeDeviceFile({
      device,
      devicesDir,
      // As the launch passes what it read: nothing.
      file: { form: undefined, name: "Studio", platform: "darwin" },
      now: later(8),
    });
    expect(read()).toMatchObject({
      form: "laptop",
      seenAt: later(8).toISOString(),
    });
  });

  it("writes again when the form changes within the week", async () => {
    await writeDeviceFile({
      device,
      devicesDir,
      file: { name: "Studio", platform: "darwin" },
      now: launch,
    });
    await writeDeviceFile({
      device,
      devicesDir,
      file: { form: "desktop", name: "Studio", platform: "darwin" },
      now: later(1),
    });
    expect(read()).toMatchObject({ form: "desktop" });
  });
});

describe("formFromPmset", () => {
  it.each([
    {
      form: "laptop",
      output:
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t87%; discharging; 5:12 remaining present: true\n",
    },
    { form: "desktop", output: "Now drawing from 'AC Power'\n" },
    // A UPS plugged into a desktop is a battery, not a built-in one.
    {
      form: "desktop",
      output:
        "Now drawing from 'AC Power'\n -Back-UPS 600 (id=1234)\t100%; charged; 0:00 remaining present: true\n",
    },
    { form: undefined, output: "" },
  ])("reads $form from $output", ({ form, output }) => {
    expect(formFromPmset(output)).toBe(form);
  });
});

describe("formFromBatteryCount", () => {
  it.each([
    { form: "laptop", output: "1\r\n" },
    { form: "desktop", output: "0\r\n" },
    { form: undefined, output: "Get-CimInstance : Access denied\r\n" },
  ])("reads $form from $output", ({ form, output }) => {
    expect(formFromBatteryCount(output)).toBe(form);
  });
});

describe("formFromPowerSupplies", () => {
  const supply = (name: string, files: Record<string, string>) => {
    fs.mkdirSync(path.join(devicesDir, name), { recursive: true });
    for (const [entry, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(devicesDir, name, entry), `${text}\n`);
    }
  };

  it("reads a laptop from a battery that powers the system", async () => {
    supply("AC", { type: "Mains" });
    supply("BAT0", { type: "Battery" });
    expect(await formFromPowerSupplies(devicesDir)).toBe("laptop");
  });

  it("reads a desktop where the only battery is a wireless mouse's", async () => {
    supply("hidpp_battery_0", { scope: "Device", type: "Battery" });
    expect(await formFromPowerSupplies(devicesDir)).toBe("desktop");
  });

  it("reads nothing where there is no power supply folder", async () => {
    expect(
      await formFromPowerSupplies(path.join(devicesDir, "missing")),
    ).toBeUndefined();
  });
});

const phone = DeviceIdSchema.parse("dev_P40NE111");

/** Writes a device's `device.json` as its own app would. */
function says(id: string, platform: string) {
  fs.mkdirSync(path.join(devicesDir, id), { recursive: true });
  fs.writeFileSync(
    path.join(devicesDir, id, DEVICE_FILE_NAME),
    JSON.stringify({ name: "Somebody's device", platform }),
  );
}

describe("workspaceHasPhone", () => {
  it.each([
    { has: false, wrote: [] },
    { has: false, wrote: [[device, "darwin"]] },
    {
      has: true,
      wrote: [
        [device, "darwin"],
        [phone, "ios"],
      ],
    },
    // A folder that is not a device's is not read.
    { has: false, wrote: [["not-a-device", "ios"]] },
  ] satisfies { has: boolean; wrote: [string, string][] }[])(
    "answers $has for $wrote",
    async ({ has, wrote }) => {
      for (const [id, platform] of wrote) {
        says(id, platform);
      }
      expect(await workspaceHasPhone(devicesDir)).toBe(has);
    },
  );

  it("answers false for a devices folder that is not there", async () => {
    expect(await workspaceHasPhone(path.join(devicesDir, "missing"))).toBe(
      false,
    );
  });

  it("reads past a device file it cannot parse", async () => {
    fs.mkdirSync(path.join(devicesDir, device), { recursive: true });
    fs.writeFileSync(file(), "{");
    says(phone, "ios");
    expect(await workspaceHasPhone(devicesDir)).toBe(true);
  });
});

/**
 * Writes a device's file again and again until `check` holds. macOS never
 * reports a change made before a new watch is up, and reports one after it
 * seconds late on a busy computer (up to 8 seen).
 */
function writtenUntil(write: () => void, check: () => void) {
  return vi.waitFor(
    () => {
      write();
      check();
    },
    { interval: 500, timeout: 15_000 },
  );
}

describe("whenWorkspaceHasPhone", () => {
  it("answers at once when a phone has already used the workspace", async () => {
    says(phone, "ios");
    expect(await whenWorkspaceHasPhone({ devicesDir })).toBe(true);
  });

  it("answers once a phone's device file arrives", async () => {
    says(device, "darwin");
    let found: boolean | undefined;
    void whenWorkspaceHasPhone({ devicesDir, settleMs: 10 }).then((answer) => {
      found = answer;
    });
    // Its first look is over by the time one begun after it is.
    expect(await workspaceHasPhone(devicesDir)).toBe(false);
    expect(found).toBeUndefined();

    await writtenUntil(
      () => says(phone, "ios"),
      () => {
        expect(found).toBe(true);
      },
    );
  }, 20_000);

  it("answers false when stopped before a phone arrives", async () => {
    const controller = new AbortController();
    const answer = whenWorkspaceHasPhone({
      devicesDir,
      signal: controller.signal,
    });
    controller.abort();
    expect(await answer).toBe(false);
  });
});

const otherComputer = DeviceIdSchema.parse("dev_0THERC0M");

/** Writes a computer's `device.json` as its app would, last run at `seenAt`. */
function computerRan(id: string, seenAt: Date | undefined) {
  fs.mkdirSync(path.join(devicesDir, id), { recursive: true });
  fs.writeFileSync(
    path.join(devicesDir, id, DEVICE_FILE_NAME),
    JSON.stringify({
      name: "Somebody's computer",
      platform: "win32",
      ...(seenAt === undefined ? {} : { seenAt: seenAt.toISOString() }),
    }),
  );
}

describe("workspaceHasOtherDevice", () => {
  const now = later(0).getTime();
  const answer = () => workspaceHasOtherDevice({ device, devicesDir, now });

  it("answers false while this computer is alone", async () => {
    computerRan(device, launch);
    expect(await answer()).toBe(false);
  });

  it("answers true for a second computer that ran the app within the month", async () => {
    computerRan(device, launch);
    computerRan(otherComputer, later(-20));
    expect(await answer()).toBe(true);
  });

  it.each([
    { seenAt: later(-40), why: "ran the app over a month ago" },
    { seenAt: undefined, why: "says nothing of when it ran" },
  ])("answers false for a second computer that $why", async ({ seenAt }) => {
    computerRan(device, launch);
    computerRan(otherComputer, seenAt);
    expect(await answer()).toBe(false);
  });

  it("answers true for a phone", async () => {
    computerRan(device, launch);
    says(phone, "ios");
    expect(await answer()).toBe(true);
  });
});

describe("whenWorkspaceHasOtherDevice", () => {
  it("answers once a second computer's device file arrives", async () => {
    computerRan(device, new Date());
    let found: boolean | undefined;
    void whenWorkspaceHasOtherDevice({ device, devicesDir, settleMs: 10 }).then(
      (answer) => {
        found = answer;
      },
    );
    // Its first look is over by the time one begun after it is.
    expect(
      await workspaceHasOtherDevice({ device, devicesDir, now: Date.now() }),
    ).toBe(false);
    expect(found).toBeUndefined();

    await writtenUntil(
      () => computerRan(otherComputer, new Date()),
      () => {
        expect(found).toBe(true);
      },
    );
  }, 20_000);
});
