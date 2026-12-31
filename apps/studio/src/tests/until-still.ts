/**
 * Waits until what `read` returns is the same for ten frames in a row, as a
 * document is once the pages it was scrolled to are drawn.
 */
export async function untilStill(read: () => string) {
  let last = read();
  for (let same = 0; same < 10;) {
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    const current = read();
    same = current === last ? same + 1 : 0;
    last = current;
  }
}
