import { createTabRouter } from "@/client/lib/tab-router";
import { folderHref } from "@/shared/computer-href";
import { RouterContextProvider } from "@tanstack/react-router";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import { useFilesStep } from "./use-files-step";

const HOME = "/Users/sam";

// Back to the folder from its parent, and forward to it from there.
it.each([{ to: -1 }, { to: 1 }])(
  "walks a tab $to to a folder by the name it was given in the tab",
  async ({ to }) => {
    const inTrips = folderHref(`${HOME}/Trips`);
    const beside = folderHref(HOME);
    const router = createTabRouter({
      history: { entries: [inTrips, beside, inTrips], index: 1 },
      pathname: beside,
    });
    const { result } = renderHook(
      () =>
        useFilesStep({
          path: "",
          root: HOME,
          select: "Trips/",
          view: "list",
        }),
      {
        wrapper: ({ children }) => (
          <RouterContextProvider router={router}>
            {children}
          </RouterContextProvider>
        ),
      },
    );

    act(() => {
      result.current.go({
        from: "Trips/",
        host: { from: `${HOME}/Trips`, to: `${HOME}/Travel` },
        to: "Travel/",
        type: "rename",
      });
    });
    await waitFor(() => {
      expect(router.history.location.href).toContain("Travel");
    });
    expect(router.history.location.state.__TSR_index).toBe(1);

    router.history.go(to);
    expect(router.history.location.href).toBe(folderHref(`${HOME}/Travel`));
  },
);
