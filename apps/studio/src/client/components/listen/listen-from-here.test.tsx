import { expect, it } from "vitest";

import { pieceFinder } from "./listen-from-here";

it("starts at the paragraph pressed, wherever its words also stand", () => {
  document.body.innerHTML = `
    <div id="turn">
      <span>Worked for 4 seconds</span>
      <h2>Opening <em>hours</em></h2>
      <p>The museum opens at ten.</p>
      <pre>npm start</pre>
      <ul><li>Bring a ticket</li><li>The museum opens at ten.</li></ul>
    </div>`;
  const turn = document.querySelector("#turn");
  const shown = [
    "Opening hours",
    "The museum opens at ten.",
    // The rest of a long paragraph, which the page can't tell apart.
    "",
    "Bring a ticket",
    "The museum opens at ten.",
  ];
  const from = (selector: string) => {
    const block = turn?.querySelector(selector);
    return turn && block ? pieceFinder(turn, block)(shown) : undefined;
  };
  expect(from("h2")).toBe(0);
  expect(from("p")).toBe(1);
  expect(from("li")).toBe(3);
  expect(from("li:last-child")).toBe(4);
  // Code isn't read, so it starts at what is read before it.
  expect(from("pre")).toBe(1);
});
