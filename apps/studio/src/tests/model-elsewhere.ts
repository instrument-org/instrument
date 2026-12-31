import { type useModelPickerThere } from "@/client/components/computer-picker";

/** `PromptInput`'s `modelElsewhere` for a box sending to another computer, which lists no models. */
export const NO_MODELS_THERE: ReturnType<
  typeof useModelPickerThere
>["pickerProps"] = {
  choice: undefined,
  isLoading: false,
  isOtherComputer: true,
  modelURI: undefined,
  models: [],
  onChoiceChange: () => undefined,
  onValueChange: () => undefined,
  selectedModel: undefined,
  usageThere: new Map(),
};
