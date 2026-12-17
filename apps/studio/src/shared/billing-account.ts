/**
 * Whether an account has no way to run Instrument's models, by the `state`
 * the platform's billing status gives it: no plan or trial, a payment that
 * failed, access taken away. A spent usage window is not that, since it
 * comes back on its own, and neither is a state the platform left empty.
 */
export function holdsBackModels(account: { state: string }): boolean {
  return (
    account.state !== "" &&
    account.state !== "active" &&
    account.state !== "limit-reached"
  );
}
