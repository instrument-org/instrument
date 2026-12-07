import { describe, expect, it } from "vitest";

import { autostartEntry } from "./login-item";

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
