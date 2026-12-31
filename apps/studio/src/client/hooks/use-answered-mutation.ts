import { useMutation, type UseMutationOptions } from "@tanstack/react-query";
import { noop } from "radashi";

/**
 * A mutation whose every answer is acted on: `onAnswer` runs for each call
 * that succeeds, in the order they are answered. A callback handed to
 * `mutate` itself is dropped once another call follows or its component is
 * gone, so it can't be what gives a person's words back to them.
 */
export function useAnsweredMutation<Answer, Input>(
  options: UseMutationOptions<Answer, Error, Input>,
) {
  const { mutateAsync } = useMutation(options);
  return (input: Input, onAnswer: (answer: Answer) => void) => {
    void mutateAsync(input).then(onAnswer, noop);
  };
}
