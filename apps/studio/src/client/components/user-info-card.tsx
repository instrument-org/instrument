import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsRow,
} from "@/client/components/settings/settings-layout";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/client/components/ui/avatar";
import { LogOutButton } from "@/client/components/log-out-button";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { getInitials } from "@/client/lib/get-initials";

/** Who is signed in, as the one row of Account's first card, with Sign out. */
export function UserInfoCard() {
  const { data: user } = useLiveUser();

  if (!user?.id) {
    return null;
  }

  return (
    <SettingsCard>
      <SettingsRow
        description={<span className="block truncate">{user.email}</span>}
        lead={
          <Avatar className="size-10 rounded-full">
            <AvatarImage alt={user.name} src={user.image || undefined} />
            <AvatarFallback className="rounded-full bg-brand-500/10 text-sm font-medium text-brand-700 dark:bg-brand-500/25 dark:text-brand-100">
              {getInitials(user.name)}
            </AvatarFallback>
          </Avatar>
        }
        title={<span className="min-w-0 truncate">{user.name}</span>}
        {...settingAnchor("account")}
      >
        <LogOutButton size="sm" />
      </SettingsRow>
    </SettingsCard>
  );
}
