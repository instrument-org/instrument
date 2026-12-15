import { describe, expectTypeOf, it } from "vitest";

import { type Session } from "./index";

declare const session: Session.Type;

describe("Session", () => {
  it("reads a task's fields and a chat's marks only off a row narrowed by its parent", () => {
    // @ts-expect-error A chat's own session has no handle.
    expectTypeOf(session.handle).toEqualTypeOf<string | undefined>();
    // @ts-expect-error A task's session is filed under no project.
    expectTypeOf(session.project).toEqualTypeOf<string | undefined>();

    if (session.parentId === undefined) {
      expectTypeOf(session).toEqualTypeOf<Session.Chat>();
      expectTypeOf(session.project).toEqualTypeOf<string | undefined>();
    } else {
      expectTypeOf(session).toEqualTypeOf<Session.Task>();
      expectTypeOf(session.handle).toEqualTypeOf<string | undefined>();
    }
  });
});
