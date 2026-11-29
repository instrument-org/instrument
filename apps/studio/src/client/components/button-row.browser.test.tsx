import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it } from "vitest";
import { ButtonRow } from "./button-row";
import { Button } from "./ui/button";

/** A folder card's four answers, the widest row a card has. */
function FolderAnswers({ width, more }: { more?: boolean; width: number }) {
  return (
    <div data-testid="card" style={{ width }}>
      <ButtonRow>
        <Button size="sm">Allow in this chat</Button>
        <Button size="sm" variant="outline">
          Always allow
        </Button>
        {more ? (
          <Button size="sm" variant="outline">
            Choose files…
          </Button>
        ) : null}
        <Button className="ml-auto" size="sm" variant="ghost">
          Don’t allow
        </Button>
      </ButtonRow>
    </div>
  );
}

function within(card: HTMLElement) {
  const edge = card.getBoundingClientRect().right;
  return [...card.querySelectorAll("button")].every(
    (button) => button.getBoundingClientRect().right <= edge + 0.5,
  );
}

describe("ButtonRow", () => {
  it("keeps the buttons in a row where they fit", async () => {
    const screen = await renderInBrowser(<FolderAnswers more width={640} />);
    const card = screen.getByTestId("card").element() as HTMLElement;
    const row = card.firstElementChild as HTMLElement;
    expect(row.dataset.stacked).toBeUndefined();
    expect(within(card)).toBe(true);
  });

  it("stacks them where a row would spill past the card", async () => {
    const screen = await renderInBrowser(<FolderAnswers more width={380} />);
    const card = screen.getByTestId("card").element() as HTMLElement;
    const row = card.firstElementChild as HTMLElement;
    expect(row.dataset.stacked).toBe("");
    expect(within(card)).toBe(true);
  });

  it("measures again when a button comes or goes", async () => {
    const screen = await renderInBrowser(<FolderAnswers width={380} />);
    const card = screen.getByTestId("card").element() as HTMLElement;
    const row = card.firstElementChild as HTMLElement;
    expect(row.dataset.stacked).toBeUndefined();
    await screen.rerender(<FolderAnswers more width={380} />);
    expect(row.dataset.stacked).toBe("");
    await screen.rerender(<FolderAnswers width={380} />);
    expect(row.dataset.stacked).toBeUndefined();
  });
});
