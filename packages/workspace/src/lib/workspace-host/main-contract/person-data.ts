import { type PersonData } from "../../person-data";
import { type FromMain } from "./from-main";

/**
 * What the person keeps and did, and where they are, as the host reaches them through
 * main. `readPersonHistory` is left out where main has no history to read
 * (`hasPersonHistory`), as main leaves it out of its own service.
 */
export function personDataFromMain({ client, start }: FromMain): PersonData {
  const { readPersonHistory, ...rows } = client.personData;
  return {
    ...rows,
    ...(start.hasPersonHistory && { readPersonHistory }),
  };
}
