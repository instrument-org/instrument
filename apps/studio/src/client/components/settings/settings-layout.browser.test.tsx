import { renderInBrowser } from "@/tests/render-browser";
import { expect, test } from "vitest";

import {
  SettingsCard,
  SettingsRow,
  SettingsSwitchRow,
} from "./settings-layout";

const WORDS =
  "Lets chats reach the other computers and devices on your network";

test("moves a control under the words only where it leaves them no room", async () => {
  const screen = await renderInBrowser(
    <SettingsCard style={{ width: 336 }}>
      <SettingsRow
        description={WORDS}
        lead={<span className="size-7 shrink-0" />}
        title="Crowded"
      >
        <span data-testid="crowded" style={{ width: 200 }} />
      </SettingsRow>
      <SettingsRow title="Short">
        <span data-testid="short" style={{ width: 200 }} />
      </SettingsRow>
      <SettingsSwitchRow description={WORDS} title="Switch">
        <span data-testid="switch" style={{ width: 200 }} />
      </SettingsSwitchRow>
    </SettingsCard>,
  );
  const boxOf = (element: Element) => element.getBoundingClientRect();
  const words = (title: string) => boxOf(screen.getByText(title).element());
  const control = (id: string) => boxOf(screen.getByTestId(id).element());

  expect(control("crowded").top).toBeGreaterThan(
    boxOf(screen.getByText(WORDS).first().element()).bottom,
  );
  expect(control("crowded").left).toBe(words("Crowded").left);
  expect(control("short").left).toBeGreaterThan(words("Short").right);
  expect(control("switch").left).toBeGreaterThanOrEqual(words("Switch").right);
});
