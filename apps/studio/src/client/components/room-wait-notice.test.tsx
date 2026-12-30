import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { renderWithProviders } from "@/tests/render";
import { RoomWaitNotice } from "./room-wait-notice";

it.each([
  ["C:", "Free up some space on C: and this chat will continue."],
  [undefined, "Free up some space and this chat will continue."],
])("says where to free up space, on %s", (drive, line) => {
  renderWithProviders(<RoomWaitNotice drive={drive} />);
  expect(screen.getByText(line)).toBeTruthy();
});
