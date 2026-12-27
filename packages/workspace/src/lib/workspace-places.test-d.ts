import { describe, expectTypeOf, it } from "vitest";

import { type WorkspacePlaces } from "./workspace-places";

/** What a place may be: a value that reads the same however often it is read. */
type Data =
  | boolean
  | number
  | string
  | undefined
  | readonly Data[]
  | { readonly [name: string]: Data };

describe("the workspace's places", () => {
  it("are data, none of them a function or an object that holds one", () => {
    expectTypeOf<WorkspacePlaces>().toExtend<Data>();
    expectTypeOf<{ at: () => string }>().not.toExtend<Data>();
    expectTypeOf<{ in: { at: () => string } }>().not.toExtend<Data>();
  });
});
