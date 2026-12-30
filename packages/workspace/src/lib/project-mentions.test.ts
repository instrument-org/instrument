import { describe, expect, it } from "vitest";

import { projectMentionIds } from "./project-mentions";

describe("projectMentionIds", () => {
  it("reads each project a message links to, once, in order", () => {
    expect(
      projectMentionIds(
        "log it in [Reading](instrument://project/prj_read) like [Daily](instrument://project/prj_day) and [Reading](instrument://project/prj_read) again",
      ),
    ).toEqual(["prj_read", "prj_day"]);
  });

  it("reads a project with brackets in its name", () => {
    expect(
      projectMentionIds("file [Taxes [2026]](instrument://project/prj_tax)"),
    ).toEqual(["prj_tax"]);
  });

  it("passes over links to anything but a project", () => {
    expect(
      projectMentionIds(
        "[Todoist](instrument://app/todoist) [site](https://example.com) [x](instrument://project/)",
      ),
    ).toEqual([]);
  });
});
