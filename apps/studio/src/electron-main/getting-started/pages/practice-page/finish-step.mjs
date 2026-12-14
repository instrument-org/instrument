// Finishes the step the practice page is on, in the tab it is open in, then
// presses Next. For a step the agent could not finish after three tries:
// `node finish-step.mjs`. It clicks and types through agent-browser, so the
// person watches it happen as if typed, with a short pause between actions.

const browser = (...words) => instrument.browser(...words);
const pause = (ms = 600) => new Promise((done) => setTimeout(done, ms));
const read = async (js) =>
  JSON.parse(await browser("eval", "--stdin", { stdin: js }));

async function click(selector) {
  await browser("scrollintoview", selector);
  await browser("click", selector);
  await pause();
}

const page = await read(`({
  url: location.href,
  step: document.title.match(/step (\\d) of 5/)?.[1] ?? null,
  pending: !document.querySelector("#next-row")?.hidden,
})`);
if (!page.url.endsWith("index.html") || page.step === null) {
  console.log(
    page.url.endsWith("index.html")
      ? "The practice page is already complete."
      : `The active tab is ${page.url}, not the practice page. Switch to its tab first.`,
  );
  process.exit(page.url.endsWith("index.html") ? 0 : 1);
}
const step = Number(page.step);

if (!page.pending) {
  if (step === 1) {
    // Tick exactly the emails whose subject names a price, then Archive.
    const rows =
      await read(`[...document.querySelectorAll("#mail .mail-row")].map((row) => ({
      gone: row.classList.contains("gone"),
      pay: /\\$\\d/.test(row.querySelector(".subj").textContent),
      ticked: row.querySelector("input").checked,
    }))`);
    for (const [i, row] of rows.entries()) {
      if (!row.gone && row.pay !== row.ticked) {
        await click(`#mail .mail-row:nth-child(${i + 1}) input`);
      }
    }
    await click("#archive");
  } else if (step === 2) {
    // The finished card is the one whose checklist reads 3/3. Pick it up, then drop it on Done.
    await browser("scrollintoview", "#board");
    await click("#card-squeeze");
    await click("#col-done");
  } else if (step === 3) {
    await click(`#cal button.day[aria-label^="Saturday"][aria-label$="sunny"]`);
  } else if (step === 4) {
    const order = await read(`({
      cart: [...document.querySelectorAll("#cart-list li:not(.empty)")].map((li) => li.textContent),
      toppings: [...document.querySelectorAll("#tops input")].map((input) => input.checked),
    })`);
    const pizzaInCart = order.cart.some((line) => line.includes("pizza"));
    if (!pizzaInCart) {
      await click(`label:has(> input[name="pizza-size"][value="Large"])`);
      // The first three toppings. Untick the others first, since the page takes three at most.
      for (const [i, on] of order.toppings.entries()) {
        if (i >= 3 && on) await click(`#tops label:nth-child(${i + 1})`);
      }
      for (const [i, on] of order.toppings.entries()) {
        if (i < 3 && !on) await click(`#tops label:nth-child(${i + 1})`);
      }
      await click("#add-pizza");
    }
    if (!order.cart.some((line) => line.includes("Lemonade"))) {
      await click("#add-lemonade");
    }
    await click("#checkout");
  } else if (step === 5) {
    await browser("scrollintoview", "#code-text");
    await pause();
    const code = (await browser("get", "text", "#code-text")).replace(
      /\D/g,
      "",
    );
    await browser("fill", "#otp input:first-of-type", code);
    await pause();
    await click("#verify-submit");
  }
}

const after = await read(`({
  pending: !document.querySelector("#next-row").hidden,
  coach: document.querySelector("#coach").textContent,
})`);
if (!after.pending) {
  console.log(`Step ${step} did not finish. The page says: ${after.coach}`);
  process.exit(1);
}
console.log(`Step ${step} done. The page says: ${after.coach}`);
await click("#next");
