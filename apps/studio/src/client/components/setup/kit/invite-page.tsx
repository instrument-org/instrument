import { BrandMark } from "@/client/components/brand-mark";
import { inviteWelcome } from "@/client/lib/invite-welcome";
import { type ClaimedInvite } from "@/shared/connect-outcome";

import { SetupFooter, SetupPage } from "./setup-page";

/** Setup's welcome after a sign-in that claimed an invite. Continue goes on with setup. */
export function InvitePage({
  invite,
  onContinue,
}: {
  invite: ClaimedInvite;
  onContinue: () => void;
}) {
  const { line, title } = inviteWelcome(invite);
  return (
    <SetupPage
      align="center"
      footer={<SetupFooter back={false} onContinue={onContinue} />}
      hero={<BrandMark className="mb-4" size={96} />}
      subtitle={line}
      title={title}
    />
  );
}
