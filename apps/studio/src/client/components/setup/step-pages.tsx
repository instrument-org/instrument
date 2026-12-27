import { type SetupStep } from "@/shared/setup";
import { type ComponentType } from "react";

import { AppsStep } from "./steps/apps";
import { FolderStep } from "./steps/folder";
import { LookStep } from "./steps/look";
import { ModelStep } from "./steps/model";
import { NotificationsStep } from "./steps/notifications";
import { type SetupStepProps } from "./step-props";
import { FreeAccountStep } from "./steps/free-account";
import { ChooseAIStep } from "./steps/choose-ai";
import { TextSizeStep } from "./steps/text-size";
import { WelcomeBackStep } from "./steps/welcome-back";

/** The page for each step. */
export const SETUP_PAGES: Record<SetupStep, ComponentType<SetupStepProps>> = {
  apps: AppsStep,
  folder: FolderStep,
  "free-account": FreeAccountStep,
  look: LookStep,
  model: ModelStep,
  notifications: NotificationsStep,
  "choose-ai": ChooseAIStep,
  "text-size": TextSizeStep,
  "welcome-back": WelcomeBackStep,
};
