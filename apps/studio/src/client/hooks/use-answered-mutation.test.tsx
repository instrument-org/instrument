import { renderWithProviders } from "@/tests/render";
import { expect, it, vi } from "vitest";

import { useAnsweredMutation } from "./use-answered-mutation";

it("acts on the answer of a call another followed, and of one whose component is gone", async () => {
  const answering: (() => void)[] = [];
  let call: ReturnType<typeof useAnsweredMutation<string, string>> | undefined;
  function Caller() {
    call = useAnsweredMutation({
      mutationFn: (input: string) =>
        new Promise<string>((resolve) => {
          answering.push(() => {
            resolve(input);
          });
        }),
    });
    return null;
  }
  const { unmount } = renderWithProviders(<Caller />);
  const onAnswer = vi.fn();

  call?.("first", onAnswer);
  call?.("second", onAnswer);
  await vi.waitFor(() => {
    expect(answering).toHaveLength(2);
  });
  unmount();
  for (const answer of answering) {
    answer();
  }

  await vi.waitFor(() => {
    expect(onAnswer.mock.calls).toEqual([["first"], ["second"]]);
  });
});
