import { renderInBrowser } from "@/tests/render-browser";
import { frameData, MotionGlobalConfig, processFrame } from "motion/react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";

import { dragPoint } from "./drag/session";
import { TabStrip } from "./tab-strip";

const tabs = ["a", "b", "c"].map((key) => ({
  icon: <span />,
  key,
  title: key,
}));

function Strip({ carriedKey }: { carriedKey?: string }) {
  return (
    <TabStrip
      carriedKey={carriedKey}
      onClose={() => undefined}
      onSelect={() => undefined}
      selectedKey="b"
      tabs={tabs}
    />
  );
}

const tab = (key: string) => {
  const element = document.querySelector(`[data-tab-key="${key}"]`);
  if (!element) {
    throw new Error(`no tab ${key}`);
  }
  return element;
};

describe("a tab carried off its strip", () => {
  it("gives its place up, and comes back drawn as it was", async () => {
    const screen = await renderInBrowser(<Strip />);
    const whole = tab("b").getBoundingClientRect().width;
    expect(whole).toBeGreaterThan(0);

    await screen.rerender(<Strip carriedKey="b" />);
    await expect.poll(() => tab("b").getBoundingClientRect().width).toBe(0);
    expect(getComputedStyle(tab("b")).opacity).toBe("0");

    await screen.rerender(<Strip />);
    await expect.poll(() => tab("b").getBoundingClientRect().width).toBe(whole);
    await expect.poll(() => getComputedStyle(tab("b")).opacity).toBe("1");
  });
});

describe("a press on a tab", () => {
  it("is the owner's to make a drag of, the tab chosen first", async () => {
    const calls: string[] = [];
    await renderInBrowser(
      <TabStrip
        onClose={() => undefined}
        onSelect={(key) => {
          calls.push(`select ${key}`);
        }}
        onTabPress={(key) => {
          calls.push(`press ${key}`);
        }}
        selectedKey="b"
        tabs={tabs}
      />,
    );
    const { left, top } = tab("c").getBoundingClientRect();
    tab("c").dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: left + 10,
        clientY: top + 4,
        isPrimary: true,
      }),
    );
    expect(calls).toEqual(["select c", "press c"]);
  });
});

describe("a tab's name", () => {
  const long = "A name far too long to fit in any tab there could ever be";
  // The pointer is parked below the strip, since a tab under it shows its X
  // and the page's pointer stays wherever an earlier test file left it.
  const strip = async (title: string, selectedKey?: string) => {
    await renderInBrowser(
      <div style={{ width: 300 }}>
        <TabStrip
          onClose={() => undefined}
          onSelect={() => undefined}
          selectedKey={selectedKey}
          tabs={[{ icon: <span />, key: "one", title }]}
        />
        <div data-testid="away" style={{ height: 40 }} />
      </div>,
    );
    await userEvent.hover(page.getByTestId("away"));
  };
  // Where the fade's two stops stand, in px left of the title's right edge.
  const stopsOf = (title: Element) =>
    [
      ...getComputedStyle(title).maskImage.matchAll(
        /calc\(100% - ([\d.]+)px\)|(100%)\)/g,
      ),
    ].map((stop) => (stop[2] ? 0 : Number(stop[1])));
  const titleOf = () => {
    const title = tab("one").querySelector(".title-fade");
    if (!title) {
      throw new Error("no title");
    }
    return title;
  };

  const closeOf = () => {
    const close = tab("one").querySelector("button");
    if (!close) {
      throw new Error("no close button");
    }
    return close;
  };
  // Where the name is gone, in px from the window's left.
  const goneAt = () =>
    titleOf().getBoundingClientRect().right - Math.min(...stopsOf(titleOf()));

  it("fades out before its close button starts when it is too long", async () => {
    await strip(long, "one");
    expect(stopsOf(titleOf())).toHaveLength(2);
    expect(goneAt()).toBeLessThan(closeOf().getBoundingClientRect().left);
  });

  it("runs to its end when its close button is not showing", async () => {
    await strip(long);
    expect(getComputedStyle(closeOf()).display).toBe("none");
    expect(stopsOf(titleOf())).toHaveLength(2);
    expect(goneAt()).toBe(titleOf().getBoundingClientRect().right);
  });

  it("fades out before its close button once the pointer is on it", async () => {
    await strip(long);
    await userEvent.hover(tab("one"));
    await expect
      .poll(() => getComputedStyle(closeOf()).display)
      .not.toBe("none");
    expect(goneAt()).toBeLessThan(closeOf().getBoundingClientRect().left);
  });

  it("shows whole, unfaded, when it fits", async () => {
    await strip("Short");
    expect(getComputedStyle(titleOf()).maskImage).toBe("none");
  });
});

describe("a tab's width", () => {
  const widths = async (titles: string[], width: number) => {
    await renderInBrowser(
      <div style={{ width }}>
        <TabStrip
          onClose={() => undefined}
          onSelect={() => undefined}
          selectedKey="t0"
          tabs={titles.map((title, index) => ({
            icon: <span />,
            key: `t${String(index)}`,
            title,
          }))}
        />
      </div>,
    );
    return titles.map((_, index) =>
      Math.round(tab(`t${String(index)}`).getBoundingClientRect().width),
    );
  };

  it("is 240px with room, however short or long its name", async () => {
    expect(
      await widths(
        ["Hi", "A name longer than any 240px tab has room for, by a lot"],
        1000,
      ),
    ).toEqual([240, 240]);
  });

  it("shares a crowded row equally, whatever the names", async () => {
    const [first, second] = await widths(
      ["Hi", "A name longer than any tab has room for"],
      300,
    );
    expect(first).toBeLessThan(240);
    expect(first).toBe(second);
  });
});

describe("a tab let go after passing other tabs", () => {
  it("settles from where it stood", async () => {
    let takeBack = () => undefined as void;
    let pass = (_left: number) => undefined as void;
    function Passed() {
      const [isHeld, setHeld] = useState(false);
      const [order, setOrder] = useState(tabs);
      takeBack = () => {
        setOrder(tabs);
        setHeld(false);
      };
      pass = (at) => {
        dragPoint.x = at;
        setOrder([tabs[0], tabs[2], tabs[1]].flatMap((each) => each ?? []));
        setHeld(true);
      };
      return (
        <TabStrip
          heldAt={isHeld ? { grabX: 0, key: "b" } : undefined}
          onClose={() => undefined}
          onSelect={() => undefined}
          selectedKey="b"
          tabs={order}
        />
      );
    }
    await renderInBrowser(<Passed />);
    const box = () => tab("b").getBoundingClientRect();
    const { left: home, width } = box();
    onTestFinished(() => {
      MotionGlobalConfig.useManualTiming = false;
    });

    const stood = home + width + 20;
    pass(stood);
    await expect.poll(() => box().left).toBeCloseTo(stood, 0);

    // With Motion's clock stopped the settle stays at its first frame, however slow
    // the machine: what is drawn then is where it starts from.
    MotionGlobalConfig.useManualTiming = true;
    flushSync(takeBack);
    for (let frame = 0; frame < 2; frame += 1) {
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
    }
    expect(box().left).toBeCloseTo(stood, 0);

    MotionGlobalConfig.useManualTiming = false;
    await expect.poll(() => box().left).toBeCloseTo(home, 0);
  });
});

describe("a tab held over a strip from elsewhere", () => {
  const orderedTabs = (keys: string[]) =>
    keys.map((key) => ({ icon: <span />, key, title: key }));

  // The pointer stands at the window's left edge, and the tab's left edge
  // at `left` from it.
  beforeEach(() => {
    dragPoint.x = 0;
  });

  function Held({ left, order }: { left: number; order: string[] }) {
    return (
      <TabStrip
        heldAt={{ grabX: -left, key: "held" }}
        onClose={() => undefined}
        onSelect={() => undefined}
        selectedKey="held"
        tabs={orderedTabs(order)}
      />
    );
  }

  it("stands at the pointer, wherever its place in the row has got to", async () => {
    const screen = await renderInBrowser(
      <Held left={150} order={["held", "a", "b"]} />,
    );
    const leftOf = () => tab("held").getBoundingClientRect().left;
    await expect.poll(leftOf).toBeCloseTo(150, 0);

    // Its place moves on to the far side of a tab, and it does not.
    await screen.rerender(<Held left={150} order={["a", "held", "b"]} />);
    await expect.poll(leftOf).toBeCloseTo(150, 0);

    await screen.rerender(<Held left={210} order={["a", "held", "b"]} />);
    await expect.poll(leftOf).toBeCloseTo(210, 0);
  });

  it("stays at the pointer while the row moves it with a transition, and has nothing left to give back", async () => {
    const WIDE = { width: "800px" };
    const Row = ({ carried, left }: { carried?: string; left?: number }) => {
      return (
        <div style={WIDE}>
          <TabStrip
            carriedKey={carried}
            heldAt={
              left === undefined ? undefined : { grabX: -left, key: "held" }
            }
            onClose={() => undefined}
            onSelect={() => undefined}
            selectedKey="held"
            tabs={orderedTabs(["a", "b", "c", "d", "held"])}
          />
        </div>
      );
    };
    const screen = await renderInBrowser(<Row left={300} />);
    const leftOf = () => tab("held").getBoundingClientRect().left;
    await expect.poll(leftOf).toBeCloseTo(300, 0);

    // The row closing up behind it moves its place a long way, with no new pointer.
    await screen.rerender(<Row carried="held" left={300} />);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(leftOf()).toBeCloseTo(300, 0);

    await screen.rerender(<Row left={300} />);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(leftOf()).toBeCloseTo(300, 0);

    // Let go, it settles into the place the row has for it, with no offset left over.
    await screen.rerender(<Row />);
    await expect
      .poll(() => getComputedStyle(tab("held")).transform)
      .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  });

  it("keeps inside the row, which cuts off anything past its ends", async () => {
    const screen = await renderInBrowser(
      <Held left={-200} order={["held", "a", "b"]} />,
    );
    const rowOf = () => {
      const row = tab("held").closest("[role=tablist]");
      if (!row) {
        throw new Error("no row");
      }
      return row.getBoundingClientRect();
    };
    await expect
      .poll(() => tab("held").getBoundingClientRect().left)
      .toBeCloseTo(rowOf().left, 0);

    await screen.rerender(<Held left={9000} order={["a", "b", "held"]} />);
    await expect
      .poll(() => tab("held").getBoundingClientRect().right)
      .toBeCloseTo(rowOf().right, 0);
  });
});

describe("a strip with more tabs than icons fit", () => {
  const many = Array.from({ length: 12 }, (_, index) => ({
    icon: <span />,
    key: `t${index}`,
    title: `Tab ${index}`,
  }));
  function Scrolling({
    selectedKey,
    shown,
  }: {
    selectedKey: string;
    shown: typeof many;
  }) {
    return (
      <div style={{ width: 400 }}>
        <TabStrip
          onClose={() => undefined}
          onSelect={() => undefined}
          selectedKey={selectedKey}
          tabs={shown}
        />
      </div>
    );
  }
  const scroller = () => {
    const element = tab("t0").closest<HTMLElement>(".overflow-x-auto");
    if (!element) {
      throw new Error("no scroller");
    }
    return element;
  };

  it("keeps each tab at its width, and the tab up in view", async () => {
    const screen = await renderInBrowser(
      <Scrolling selectedKey="t0" shown={many} />,
    );
    const width = tab("t1").getBoundingClientRect().width;
    expect(tab("t11").getBoundingClientRect().width).toBe(width);
    expect(scroller().scrollWidth).toBeGreaterThan(scroller().clientWidth);

    await screen.rerender(<Scrolling selectedKey="t11" shown={many} />);
    await expect
      .poll(() => {
        const box = scroller().getBoundingClientRect();
        return tab("t11").getBoundingClientRect().right <= box.right;
      })
      .toBe(true);
  });

  it("grows a tab in and collapses one closed to nothing", async () => {
    const few = many.slice(0, 2);
    const screen = await renderInBrowser(
      <Scrolling selectedKey="t0" shown={few} />,
    );

    await screen.rerender(
      <Scrolling selectedKey="t0" shown={many.slice(0, 3)} />,
    );
    expect(tab("t2").hasAttribute("data-arriving")).toBe(true);
    await expect
      .poll(
        () =>
          tab("t2").getBoundingClientRect().width ===
          tab("t1").getBoundingClientRect().width,
      )
      .toBe(true);

    // A slow machine can finish the collapse and drop the tab before the
    // rerender returns, so the close is watched for as it happens, and a
    // tab already gone counts as collapsed.
    const closed = () =>
      document.querySelector('[data-tab-key="t2"]') ?? undefined;
    let isClosing = false;
    const watchClose = new MutationObserver(() => {
      const t2 = closed();
      isClosing ||= !t2 || t2.getAttribute("aria-hidden") === "true";
    });
    watchClose.observe(document.body, {
      attributeFilter: ["aria-hidden"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    await screen.rerender(<Scrolling selectedKey="t0" shown={few} />);
    watchClose.disconnect();
    expect(isClosing).toBe(true);
    await expect
      .poll(() => closed()?.getBoundingClientRect().width ?? 0)
      .toBe(0);
  });

  it("loses no scroll in a jump as a collapsed tab is taken away", async () => {
    const screen = await renderInBrowser(
      <Scrolling selectedKey="t11" shown={many} />,
    );
    await expect
      .poll(() => scroller().scrollLeft)
      .toBe(scroller().scrollWidth - scroller().clientWidth);
    // Every frame from the close until the tab is gone: the row shrinks as the
    // tab narrows, and taking the tab away once it is nothing moves nothing.
    // Motion's clock is stepped a frame at a time from here, so a runner that
    // draws nothing for part of the ease still sees each frame of it.
    MotionGlobalConfig.useManualTiming = true;
    onTestFinished(() => {
      MotionGlobalConfig.useManualTiming = false;
    });
    const frames: { hasTab: boolean; scrollWidth: number }[] = [];
    let at = frameData.timestamp;
    await screen.rerender(
      <Scrolling selectedKey="t10" shown={many.slice(0, 11)} />,
    );
    // Two seconds of frames at most, each followed by one the browser draws,
    // so React can take the tab away once its ease ends.
    for (let step = 0; step < 120; step++) {
      const hasTab = document.querySelector('[data-tab-key="t11"]') !== null;
      frames.push({ hasTab, scrollWidth: scroller().scrollWidth });
      if (!hasTab) {
        break;
      }
      processFrame((at += 1000 / 60));
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
    }
    const gone = frames.findIndex(({ hasTab }) => !hasTab);
    const before = frames[gone - 1];
    const after = frames[gone];
    expect(before && after).toBeTruthy();
    expect(
      Math.abs((before?.scrollWidth ?? 0) - (after?.scrollWidth ?? 0)),
    ).toBeLessThanOrEqual(1);
  });
});

describe("a strip that squeezes", () => {
  const many = Array.from({ length: 30 }, (_, index) => ({
    icon: <span />,
    key: `t${index}`,
    title: `Tab ${index}`,
  }));
  function Squeezing({ count, width }: { count: number; width: number }) {
    return (
      <div style={{ width }}>
        <TabStrip
          onClose={() => undefined}
          onSelect={() => undefined}
          selectedKey="t0"
          tabs={many.slice(0, count)}
        />
      </div>
    );
  }
  const scroller = () => document.querySelector(".overflow-x-auto");

  it("narrows its tabs before it scrolls", async () => {
    await renderInBrowser(<Squeezing count={8} width={400} />);
    expect(scroller()).toBeNull();
    expect(tab("t7").getBoundingClientRect().width).toBeLessThan(80);
  });

  it("keeps a few characters of each name on a tab too narrow for a whole one", async () => {
    await renderInBrowser(<Squeezing count={8} width={600} />);
    const { width } = tab("t7").getBoundingClientRect();
    expect(width).toBeGreaterThanOrEqual(60);
    expect(width).toBeLessThan(80);
    const name = [...tab("t7").querySelectorAll("span")].find(
      (element) => element.textContent === "Tab 7",
    );
    expect(name?.classList.contains("sr-only")).toBe(false);
    expect(name?.getBoundingClientRect().width).toBeGreaterThan(10);
  });

  it("opens a tab beside ones still narrowing without lying over them", async () => {
    const screen = await renderInBrowser(<Squeezing count={2} width={600} />);
    let worst = 0;
    let isWatching = true;
    const watch = () => {
      const boxes = [...document.querySelectorAll("[data-tab-key]")].map(
        (element) => element.getBoundingClientRect(),
      );
      for (const [index, box] of boxes.entries()) {
        const before = boxes[index - 1];
        if (before) {
          worst = Math.max(worst, before.right - box.left);
        }
      }
      if (isWatching) {
        requestAnimationFrame(watch);
      }
    };
    requestAnimationFrame(watch);
    for (const count of [3, 4, 5, 6]) {
      await screen.rerender(<Squeezing count={count} width={600} />);
    }
    await expect
      .poll(
        () =>
          tab("t5").getBoundingClientRect().width ===
          tab("t1").getBoundingClientRect().width,
      )
      .toBe(true);
    isWatching = false;
    expect(worst).toBeLessThan(0.5);
  });

  it("scrolls its tabs as icons, the one up named, once icons no longer fit", async () => {
    await renderInBrowser(<Squeezing count={30} width={400} />);
    await expect.poll(() => scroller() !== null).toBe(true);
    expect(tab("t29").getBoundingClientRect().width).toBe(32);
    expect(tab("t0").getBoundingClientRect().width).toBeGreaterThan(32);
    const row = scroller();
    expect(row && row.scrollWidth > row.clientWidth).toBe(true);
  });
});

describe("a page tab's tooltip", () => {
  it("keeps a long address inside it", async () => {
    const address = `example.com/${"a-very-long-path-segment-".repeat(12)}?q=${"x".repeat(80)}`;
    await renderInBrowser(
      <TabStrip
        onClose={() => undefined}
        onSelect={() => undefined}
        selectedKey="a"
        tabs={[
          {
            icon: <span />,
            key: "a",
            title: "A page",
            tooltip: { detail: address, title: "A page" },
          },
        ]}
      />,
    );

    await userEvent.hover(tab("a"));
    const tooltip = () =>
      document.querySelector<HTMLElement>('[data-slot="tooltip-content"]');
    await expect.poll(tooltip).toBeTruthy();
    const content = tooltip();
    if (!content) {
      throw new Error("no tooltip");
    }
    const detail = [...content.querySelectorAll("div")].find(
      (element) => element.textContent === address,
    );
    if (!detail) {
      throw new Error("no address line");
    }

    // On one line, cut at its end.
    expect(getComputedStyle(detail).textOverflow).toBe("ellipsis");
    expect(detail.clientHeight).toBeLessThan(24);
    expect(detail.getBoundingClientRect().right).toBeLessThanOrEqual(
      content.getBoundingClientRect().right,
    );
  });
});

describe("a tab closed from under the pointer", () => {
  function Closing({
    onAsked = (leave) => {
      leave();
    },
  }: {
    /** Takes what makes a closed tab leave the list, which a page's does once its page has answered. */
    onAsked?: (leave: () => void) => void;
  }) {
    const [open, setOpen] = useState(["a", "b", "c", "d"]);
    return (
      <div style={{ width: 600 }}>
        <TabStrip
          onClose={(key) => {
            onAsked(() => {
              setOpen((keys) => keys.filter((each) => each !== key));
            });
          }}
          onSelect={() => undefined}
          selectedKey="a"
          tabs={open.map((key) => ({ icon: <span />, key, title: key }))}
        />
        <div data-testid="away" style={{ height: 40 }} />
      </div>
    );
  }
  const widthOf = (key: string) => tab(key).getBoundingClientRect().width;
  const closeOf = (key: string) => {
    const close = tab(key).querySelector("button");
    if (!close) {
      throw new Error(`no close on ${key}`);
    }
    return close;
  };

  it("leaves the others their widths, the next close under the pointer, until the pointer leaves", async () => {
    await renderInBrowser(<Closing />);
    const share = widthOf("c");
    await userEvent.hover(tab("b"));
    const { left } = closeOf("b").getBoundingClientRect();
    // Read every frame of the collapse: a held width that eases in lets the
    // tabs widen into the closing tab's room and narrow again as it ends.
    let widest = 0;
    let isWatching = true;
    const watch = () => {
      if (isWatching) {
        widest = Math.max(widest, widthOf("c"));
        requestAnimationFrame(watch);
      }
    };
    requestAnimationFrame(watch);
    await userEvent.click(closeOf("b"));
    await expect
      .poll(() => document.querySelector('[data-tab-key="b"]'))
      .toBeNull();
    isWatching = false;
    expect(widest).toBeCloseTo(share, 0);
    expect(widthOf("c")).toBeCloseTo(share, 0);
    await userEvent.hover(tab("c"));
    expect(closeOf("c").getBoundingClientRect().left).toBeCloseTo(left, 0);

    // Given its room back, it eases into it over frames rather than in one.
    // Motion's clock is stepped a frame at a time from here, so a runner that
    // draws nothing for the whole ease still sees each frame of it.
    MotionGlobalConfig.useManualTiming = true;
    onTestFinished(() => {
      MotionGlobalConfig.useManualTiming = false;
    });
    await userEvent.hover(page.getByTestId("away"));
    const released: number[] = [];
    let at = frameData.timestamp;
    await expect
      .poll(
        () => {
          processFrame((at += 1000 / 60));
          released.push(widthOf("c"));
          const last = released.at(-1) ?? 0;
          return last > share + 10 && last === released.at(-2);
        },
        { interval: 0 },
      )
      .toBe(true);
    const settled = released.at(-1) ?? 0;
    expect(
      released.filter((width) => width > share + 1 && width < settled - 1),
    ).not.toHaveLength(0);
  });

  it("leaves the others their widths while the ones closed wait on their pages, and once they go", async () => {
    const leaving: (() => void)[] = [];
    await renderInBrowser(
      <Closing
        onAsked={(leave) => {
          leaving.push(leave);
        }}
      />,
    );
    const share = widthOf("d");
    const widths: number[] = [];
    let isWatching = true;
    const watch = () => {
      if (isWatching) {
        widths.push(widthOf("d"));
        requestAnimationFrame(watch);
      }
    };
    requestAnimationFrame(watch);
    await userEvent.click(closeOf("a"));
    await userEvent.hover(tab("b"));
    await userEvent.click(closeOf("b"));
    // Longer than a tab takes to come to a new width.
    await expect.poll(() => widths.length).toBeGreaterThan(20);
    for (const [at, leave] of leaving.entries()) {
      leave();
      const key = ["a", "b"][at];
      await expect
        .poll(() => document.querySelector(`[data-tab-key="${key}"]`))
        .toBeNull();
    }
    isWatching = false;
    expect(leaving).toHaveLength(2);
    expect(Math.min(...widths)).toBeCloseTo(share, 0);
    expect(Math.max(...widths)).toBeCloseTo(share, 0);
  });
});

describe("a row first drawn too narrow for its tabs", () => {
  it("keeps the tab up in view", async () => {
    const nine = Array.from({ length: 9 }, (_, index) => ({
      icon: <span />,
      key: `n${index}`,
      title: `n${index}`,
    }));
    await renderInBrowser(
      <div style={{ width: 300 }}>
        <TabStrip
          onClose={() => undefined}
          onNew={() => undefined}
          onSelect={() => undefined}
          selectedKey="n8"
          tabs={nine}
        />
      </div>,
    );
    const right = () => tab("n8").getBoundingClientRect().right;

    await expect.poll(right).toBeLessThan(310);
  });
});
