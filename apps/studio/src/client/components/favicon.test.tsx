import { askAgainForPageIcon, siteIconChanged } from "@/client/lib/favicon-url";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../tests/render";
import { Favicon, FaviconFallback, PageFavicon } from "./favicon";

function renderFavicon(url: string) {
  renderWithProviders(
    <TooltipProvider>
      <Favicon url={url} />
    </TooltipProvider>,
  );
  return screen.getAllByRole("img").at(-1) as HTMLImageElement;
}

describe("Favicon", () => {
  // The proxy answers a site it has no icon for with a 16px globe of its own,
  // under a 404 an <img> draws anyway; asked for 64, so small an answer is the
  // stand-in, and the site itself is asked next.
  it("asks the app's own icon store, by host and the page", () => {
    const image = renderFavicon("https://example.com/some/page?q=1");
    expect(image.src).toMatch(
      /:\/\/site-icon\/example\.com\?theme=light&page=https%3A%2F%2Fexample\.com%2Fsome%2Fpage%3Fq%3D1$/,
    );
  });

  it("draws a globe of its own when the icon does not load, and at once on the next render", () => {
    const image = renderFavicon("https://no-icon.example.com/page");
    fireEvent.error(image);

    const globe = screen.getByRole("img", {
      name: "Favicon for no-icon.example.com",
    });
    expect(globe.tagName).toBe("svg");

    renderFavicon("https://no-icon.example.com/other");
    expect(
      screen
        .getAllByRole("img", { name: "Favicon for no-icon.example.com" })
        .every((element) => element.tagName === "svg"),
    ).toBe(true);
  });

  it("retries mounted icons for the same host at a fresh address when a page supplies one", () => {
    const host = "recovered-icon.example.com";
    const first = renderFavicon(`https://${host}/first`);
    const second = renderFavicon(`https://${host}/second`);
    fireEvent.error(first);

    expect(
      screen
        .getAllByRole("img", { name: `Favicon for ${host}` })
        .map((icon) => icon.tagName),
    ).toEqual(["svg", "svg"]);

    act(() => {
      siteIconChanged(`https://${host}/third`);
    });

    const recovered = screen.getAllByRole("img", {
      name: `Favicon for ${host}`,
    });
    expect(recovered.map((icon) => icon.tagName)).toEqual(["IMG", "IMG"]);
    expect(recovered.map((icon) => icon.getAttribute("src"))).toEqual([
      `${first.src}&retry=1`,
      `${second.src}&retry=1`,
    ]);
  });
});

describe("PageFavicon", () => {
  const icon = "https://static.example.org/gone.png";
  /** The page's mark drawn anew, as a tab or a row brought up is. */
  const drawn = (url: string) => {
    const { container } = renderWithProviders(
      <PageFavicon favicon={icon} hasTooltip={false} url={url} />,
    );
    return () => container.querySelector("img");
  };

  it("draws the site's icon at once where the one its page named failed, until the page loads again and it comes", () => {
    const first = drawn("https://shop.example.org/one");
    const named = first()?.src;
    expect(named).toContain("://page-icon/");
    fireEvent.error(first() as HTMLImageElement);
    expect(first()?.src).toContain("://site-icon/");

    const second = drawn("https://shop.example.org/two");
    expect(second()?.src).toContain("://site-icon/");

    const asked: HTMLImageElement[] = [];
    vi.stubGlobal("Image", function (this: unknown) {
      const image = document.createElement("img");
      asked.push(image);
      return image;
    });
    askAgainForPageIcon(icon, "https://shop.example.org/two");
    vi.unstubAllGlobals();
    expect(asked.map((image) => image.src)).toEqual([`${named}&again=1`]);
    expect(second()?.src).toContain("://site-icon/");

    act(() => {
      asked[0]?.dispatchEvent(new Event("load"));
    });
    expect(first()?.src).toBe(`${named}&again=1`);
    expect(second()?.src).toBe(`${named}&again=1`);
  });
});

describe("FaviconFallback", () => {
  it.each([
    ["https://example.com", "E"],
    ["https://www.northwind.com", "N"],
    ["https://accounts.northwind.com/login", "N"],
    ["https://shop.northwind.co.uk", "N"],
    ["http://localhost:3000", "globe"],
    ["http://app.localhost", "globe"],
    ["http://127.0.0.1:47123/pricing", "globe"],
    ["http://192.168.1.20", "globe"],
    ["http://[::1]:8080", "globe"],
  ])("draws %s as %s", (label, expected) => {
    const { container } = renderWithProviders(
      <FaviconFallback label={label} />,
    );
    const drawn = container.querySelector("text")?.textContent ?? "globe";
    expect(container.querySelector("circle") !== null).toBe(
      expected === "globe",
    );
    expect(drawn).toBe(expected);
  });
});
