import { describe, expect, it, vi } from "vitest";

const system = vi.hoisted(() => ({
  settings: { executableWillLaunchAtLogin: false, openAtLogin: false },
}));
vi.mock("electron", () => ({
  app: { getLoginItemSettings: () => system.settings },
}));

const { autostartEntry, opensAtLogin } = await import("./login-item");

describe("opensAtLogin on Windows", () => {
  it.each([
    { isOn: true, name: "on", opens: true },
    // Off in Task Manager or Settings > Apps > Startup, which keep its entry.
    { isOn: false, name: "turned off in Windows", opens: false },
  ])("is $opens for an entry $name", ({ isOn, opens }) => {
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    system.settings = { executableWillLaunchAtLogin: isOn, openAtLogin: true };
    expect(opensAtLogin()).toBe(opens);
    vi.restoreAllMocks();
  });
});

describe("autostartEntry", () => {
  it("quotes a program path the desktop would split or expand", () => {
    expect(
      autostartEntry({
        executable: String.raw`/home/linux-user/My Apps/$HOME/50% \ Instrument.AppImage`,
        name: "Instrument",
      }),
    ).toMatchInlineSnapshot(`
      "[Desktop Entry]
      Type=Application
      Name=Instrument
      Exec="/home/linux-user/My Apps/\\\\$HOME/50%% \\\\\\\\ Instrument.AppImage" --opened-at-login
      X-GNOME-Autostart-enabled=true
      "
    `);
  });

  it("leaves a plain path as it is", () => {
    expect(
      autostartEntry({
        executable: "/opt/Instrument/instrument",
        name: "Instrument",
      }).split("\n")[3],
    ).toBe("Exec=/opt/Instrument/instrument --opened-at-login");
  });
});
