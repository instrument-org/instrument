import { AccountStopModal } from "@/client/components/studio-modals/account-stop-modal";
import { AddBookmarkModal } from "@/client/components/studio-modals/add-bookmark-modal";
import { ConnectAnswers } from "@/client/components/studio-modals/connect-answers";
import { ClearBrowsingDataModal } from "@/client/components/studio-modals/clear-browsing-data-modal";
import { DefaultModelModal } from "@/client/components/studio-modals/default-model-modal";
import { DeleteChatModal } from "@/client/components/studio-modals/delete-chat-modal";
import { DeleteProjectModal } from "@/client/components/studio-modals/delete-project-modal";
import { EditAccountModal } from "@/client/components/studio-modals/edit-account-modal";
import { EditPlanAccountModal } from "@/client/components/studio-modals/edit-plan-account-modal";
import { ExtensionInstallModal } from "@/client/components/studio-modals/extension-install-modal";
import { LoginModal } from "@/client/components/studio-modals/login-modal";
import { ManageProviderModal } from "@/client/components/studio-modals/manage-provider-modal";
import { ReportDialog } from "@/client/components/studio-modals/report-dialog";
import { ScheduleInstructionsModal } from "@/client/components/studio-modals/schedule-instructions-modal";
import { ShortcutGuideModal } from "@/client/components/studio-modals/shortcut-guide-modal";
import { ProjectDetailsModal } from "@/client/components/studio-modals/project-details-modal";
import { WebsiteWaitModal } from "@/client/components/studio-modals/website-wait-modal";
import { BuiltInPageOpener } from "@/client/components/window/built-in-pages";

/**
 * Mounts the app-wide modals once at the window root so each `<Dialog>`
 * floats over everything. Each reads its own atom (a view over the shared
 * `studioModalAtom` slot) and renders nothing until opened; at most one is
 * open at a time, and opening another replaces it rather than stacking.
 * Beside them, the wait on the
 * browser, which main holds and no modal replaces, the connect answers
 * no surface on screen took (`ConnectAnswers`), and the opener of the built-in pages
 * (Settings, Memory, Skills, History), which open as tabs.
 */
export function StudioModals() {
  return (
    <>
      <AccountStopModal />
      <AddBookmarkModal />
      <ClearBrowsingDataModal />
      <DefaultModelModal />
      <DeleteChatModal />
      <DeleteProjectModal />
      <EditAccountModal />
      <EditPlanAccountModal />
      <ExtensionInstallModal />
      <LoginModal />
      <ManageProviderModal />
      <ConnectAnswers />
      <ReportDialog />
      <BuiltInPageOpener />
      <ScheduleInstructionsModal />
      <ShortcutGuideModal />
      <ProjectDetailsModal />
      <WebsiteWaitModal />
    </>
  );
}
