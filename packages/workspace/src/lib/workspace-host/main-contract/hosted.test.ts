import { describe, expect, it } from "vitest";

import { createSnapshot } from "../../snapshot";
import { mainStateOf } from "../main-state";
import { standInMain } from "../../../test/helpers/stand-in-main";
import { unavailableWebSearchClient } from "../../../schemas/web-search";
import { type MainState } from "../protocol";
import { hostedFromMain } from "./hosted";

describe("the hosted features", () => {
  it("are read from the host's copy of main's state", () => {
    const state = createSnapshot<MainState>("Main's state");
    state.set(
      mainStateOf(
        standInMain({
          hosted: {
            isHostedFeatureAvailable: () => false,
            isPlatformSearchForEveryModel: () => true,
            webSearch: unavailableWebSearchClient,
          },
        }),
      ),
    );
    const hosted = hostedFromMain(state);

    expect(hosted.isHostedFeatureAvailable?.("decisions")).toBe(false);
    expect(hosted.isPlatformSearchForEveryModel?.()).toBe(true);

    state.update({ hosted: { available: {}, searchForEveryModel: false } });
    expect(hosted.isHostedFeatureAvailable?.("decisions")).toBeUndefined();
    expect(hosted.isPlatformSearchForEveryModel?.()).toBe(false);
  });
});
