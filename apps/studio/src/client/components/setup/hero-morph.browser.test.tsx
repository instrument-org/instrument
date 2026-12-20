import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { PackedFolder } from "./folder-illustration";
import { SetupPage } from "./kit/setup-page";
import { SetupPageSwitch } from "./kit/setup-page-switch";
import { WelcomeBurst } from "./welcome-burst";

/** Welcome and the folder page, as the folder step switches them. */
function WelcomeAndFolder() {
  const [page, setPage] = useState("welcome");
  return (
    <div className="flex h-180 w-270 flex-col">
      <button
        onClick={() => {
          setPage(page === "welcome" ? "folder" : "welcome");
        }}
      >
        Switch
      </button>
      <SetupPageSwitch
        depth={page === "welcome" ? 0 : 1}
        page={page}
        sharedHero={["welcome", "folder"]}
      >
        {page === "welcome" ? (
          <SetupPage hero={<WelcomeBurst />} title="Welcome" />
        ) : (
          <SetupPage hero={<PackedFolder />} title="Folder" />
        )}
      </SetupPageSwitch>
    </div>
  );
}

/**
 * The first frame of each piece's flight, by its name, recorded as the flight
 * is started: a flight runs 650 ms of real time, which a click's round trip
 * and the wait for the page can take up before the test reads it.
 */
function recordFlights() {
  const flights = new Map<string, Keyframe | undefined>();
  const animate = Element.prototype.animate;
  const spy = vi
    .spyOn(Element.prototype, "animate")
    .mockImplementation(function (this: Element, keyframes, options) {
      const name = this instanceof HTMLElement && this.dataset.heroPiece;
      if (name && Array.isArray(keyframes)) {
        flights.set(name, keyframes[0]);
      }
      return animate.call(this, keyframes, options);
    });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return flights;
}

describe("Welcome and the folder page's picture", () => {
  it("flies each page from its tilt on Welcome to its tilt in the folder, and back", async () => {
    const screen = await renderInBrowser(<WelcomeAndFolder />);
    const flights = recordFlights();
    await screen.getByRole("button", { name: "Switch" }).click();
    await expect.element(screen.getByText("Folder")).toBeVisible();
    // Welcome's photo leans 7°, the packed folder's -60°.
    expect(flights.get("photo")?.transform).toContain("rotate(67deg)");
    expect(flights.get("pdf")?.transform).toContain("rotate(-68deg)");
    // The folder grows out of the app icon, which hides as it does.
    expect(flights.get("vessel")?.transform).toMatch(/scale\(0\.\d+\)/);

    flights.clear();
    await screen.getByRole("button", { name: "Switch" }).click();
    await expect.element(screen.getByText("Welcome")).toBeVisible();
    expect(flights.get("photo")?.transform).toContain("rotate(-67deg)");
  });
});
