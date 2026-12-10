import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ArrivingWords } from "./arriving-words";

const fades = (word: string) =>
  screen.getByText(word).getAttribute("data-stream-word") === "";

describe("ArrivingWords", () => {
  it("fades in only the words added to the end, and a different line whole", () => {
    const { rerender } = renderWithProviders(
      <ArrivingWords text="Opening the" />,
    );
    const first = screen.getByText("Opening");
    expect(fades("Opening")).toBe(false);

    rerender(<ArrivingWords text="Opening the plan sheet" />);
    expect(screen.getByText("Opening")).toBe(first);
    expect(fades("Opening")).toBe(false);
    expect(fades("sheet")).toBe(true);

    rerender(<ArrivingWords text="Opening the budget" />);
    expect(screen.getByText("Opening")).not.toBe(first);
    expect(fades("Opening")).toBe(true);
  });

  it("gives each stretch's words its class", () => {
    renderWithProviders(
      <ArrivingWords
        stretches={() => [
          { text: "Dear " },
          { className: "text-muted-foreground", text: "[Landlord's name]" },
          { text: "," },
        ]}
        text="Dear [Landlord's name],"
      />,
    );
    expect(screen.getByText("name]").className).toBe("text-muted-foreground");
    expect(screen.getByText(",").className).toBe("");
  });
});
