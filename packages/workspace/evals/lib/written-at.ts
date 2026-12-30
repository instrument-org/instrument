/**
 * Runs `work` with the clock at `when`. A record is stamped with the moment
 * it is written, and a chat's last activity is its newest record, so a chat
 * seeded today reads as active today whatever its messages say.
 */
export async function writtenAt<T>(
  when: number,
  work: () => Promise<T>,
): Promise<T> {
  const RealDate = Date;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args: unknown[]) =>
      // `Reflect.construct` answers `any`; a Date's constructor makes a Date.
      Reflect.construct(target, args.length === 0 ? [when] : args) as Date,
    get: (target, key, receiver) =>
      key === "now"
        ? () => when
        : (Reflect.get(target, key, receiver) as unknown),
  });
  try {
    return await work();
  } finally {
    globalThis.Date = RealDate;
  }
}
