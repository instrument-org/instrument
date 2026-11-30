import { commandTarget } from "@/client/lib/keyboard-place";
import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ViewerToolbar, ViewerZoomControl } from "./viewer-toolbar";
import { ViewerToolbarIntoContext } from "./viewer-toolbar-into";

/** A file viewer whose toolbar is drawn into the row above it, as a file beside its folder has. */
function Viewer({ hasFit }: { hasFit: boolean }) {
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  return (
    <>
      <div ref={setRow} />
      <input aria-label="Folder search" />
      <div data-find-surface="">
        <ViewerToolbarIntoContext value={row}>
          <ViewerToolbar>
            <ViewerZoomControl
              onFit={
                hasFit
                  ? () => {
                      setZoom(0.99);
                    }
                  : undefined
              }
              onZoomChange={setZoom}
              zoom={zoom}
            />
          </ViewerToolbar>
        </ViewerToolbarIntoContext>
        <div aria-label="Document" tabIndex={-1}>
          {`zoom ${zoom}`}
        </div>
      </div>
    </>
  );
}

const chord = (name: "zoomIn" | "zoomOut" | "zoomReset") => {
  let answered = false;
  act(() => {
    const zoom = commandTarget("zoom")?.zoom;
    zoom?.(name);
    answered = zoom !== undefined;
  });
  return answered;
};

describe("a file viewer's zoom chords", () => {
  it("zoom the document while the keyboard is in its viewer", () => {
    renderWithProviders(<Viewer hasFit />);
    screen.getByLabelText("Document").focus();
    expect(chord("zoomIn")).toBe(true);
    expect(chord("zoomIn")).toBe(true);
    expect(screen.getByLabelText("Document").textContent).toBe("zoom 1.25");
    expect(chord("zoomOut")).toBe(true);
    expect(screen.getByLabelText("Document").textContent).toBe("zoom 1.1");
    expect(chord("zoomReset")).toBe(true);
    expect(screen.getByLabelText("Document").textContent).toBe("zoom 0.99");
  });

  it("go back to 100% for a document with no fit", () => {
    renderWithProviders(<Viewer hasFit={false} />);
    screen.getByLabelText("Document").focus();
    chord("zoomIn");
    chord("zoomReset");
    expect(screen.getByLabelText("Document").textContent).toBe("zoom 1");
  });

  it("leave the window's zoom to the window with the keyboard elsewhere", () => {
    renderWithProviders(<Viewer hasFit />);
    screen.getByLabelText("Folder search").focus();
    expect(chord("zoomIn")).toBe(false);
    expect(screen.getByLabelText("Document").textContent).toBe("zoom 1");
  });
});
