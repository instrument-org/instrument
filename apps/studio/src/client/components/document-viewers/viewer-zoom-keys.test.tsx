import { commandTarget } from "@/client/lib/keyboard-place";
import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ViewerToolbar, ViewerZoomControl } from "./viewer-toolbar";

/** A file viewer with its zoom in its toolbar, and a field outside it. */
function Viewer({ hasFit }: { hasFit: boolean }) {
  const [zoom, setZoom] = useState(1);
  return (
    <>
      <input aria-label="Folder search" />
      <div data-find-surface="">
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
