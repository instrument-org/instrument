/**
 * The order through every stop that takes the fewest minutes in all, from
 * `start` to `end`, or to whichever stop comes last where there is no end.
 * Undefined where no order reaches every stop. It weighs every order, by the
 * set of stops visited and the last of them, so it is for a handful of stops.
 */
export function fastestOrder({
  end,
  minutes,
  start,
  stops,
}: {
  end?: string;
  minutes: (from: string, to: string) => number;
  start: string;
  stops: string[];
}): string[] | undefined {
  let ways = new Map<string, { order: string[]; total: number }>([
    ["", { order: [start], total: 0 }],
  ]);
  for (const _ of stops) {
    const longer: typeof ways = new Map();
    for (const { order, total } of ways.values()) {
      for (const stop of stops.filter(
        (each) => !order.slice(1).includes(each),
      )) {
        const next = {
          order: [...order, stop],
          total: total + minutes(order.at(-1) ?? start, stop),
        };
        const key = JSON.stringify([next.order.slice(1).toSorted(), stop]);
        if (next.total < (longer.get(key)?.total ?? Infinity)) {
          longer.set(key, next);
        }
      }
    }
    ways = longer;
  }
  const whole = [...ways.values()].map(({ order, total }) =>
    end === undefined
      ? { order, total }
      : {
          order: [...order, end],
          total: total + minutes(order.at(-1) ?? start, end),
        },
  );
  const best = whole.toSorted((one, other) => one.total - other.total).at(0);
  return best === undefined || best.total === Infinity ? undefined : best.order;
}
