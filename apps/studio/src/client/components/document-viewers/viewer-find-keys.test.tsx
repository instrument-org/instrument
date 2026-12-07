import { findAgainForKeyboard } from "@/client/lib/find-targets";
import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ViewerFindControl, ViewerToolbar } from "./viewer-toolbar";

/** A file viewer with find in its toolbar, over three matches of its query. */
function Viewer({ initialQuery }: { initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const count = query === "" ? 0 : 3;
  return (
    <div data-find-surface="">
      <ViewerToolbar>
        <ViewerFindControl
          activeMatch={active}
          matchCount={count}
          onNextMatch={() => {
            setActive((active + 1) % count);
          }}
          onPreviousMatch={() => {
            setActive((active - 1 + count) % count);
          }}
          onQueryChange={setQuery}
          query={query}
        />
      </ViewerToolbar>
      <div aria-label="Document" tabIndex={-1}>
        {`match ${active}`}
      </div>
    </div>
  );
}

const findAgain = (forward: boolean) => {
  act(() => {
    findAgainForKeyboard(forward);
  });
};

describe("Find Next in a file viewer", () => {
  it("steps through the query's matches with find closed", () => {
    renderWithProviders(<Viewer initialQuery="budget" />);
    screen.getByLabelText("Document").focus();
    findAgain(true);
    findAgain(true);
    expect(screen.getByLabelText("Document").textContent).toBe("match 2");
    findAgain(false);
    expect(screen.getByLabelText("Document").textContent).toBe("match 1");
    expect(document.activeElement).toBe(screen.getByLabelText("Document"));
  });

  it("puts the keyboard in the search field when there is no query", () => {
    renderWithProviders(<Viewer initialQuery="" />);
    screen.getByLabelText("Document").focus();
    findAgain(true);
    expect(document.activeElement).toBe(screen.getByPlaceholderText("Search"));
    expect(screen.getByLabelText("Document").textContent).toBe("match 0");
  });
});
