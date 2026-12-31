import { pressDefaultOnReturn } from "@/client/components/ui/press-default";
import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import { dialogSurface } from "@/client/components/ui/dialog-surface";
import { cn } from "@/client/lib/utils";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { displayLocale } from "@/client/lib/display-locale";
import { rpcClient } from "@/client/rpc/client";
import {
  type GuestCertificateRequest,
  type GuestSignIn,
} from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { typedInSignIns } from "@/client/components/window/typed-answers";
import { PageErrorLayout } from "@/client/components/window/page-error-layout";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

/** The oldest sign-in a tab's page is waiting on, or null. */
export function useGuestSignIn(
  targetId: BrowserTargetId | null,
): GuestSignIn | null {
  const { data } = useQuery(
    rpcClient.browser.live.signIns.experimental_liveOptions(),
  );
  return data?.find((signIn) => signIn.targetId === targetId) ?? null;
}

/**
 * What a site asking for a username and password puts over its tab, the way
 * a browser's own sign-in sheet does. What is typed goes to the page's
 * request and nowhere else, and is there when the person comes back from
 * another tab (`typedInSignIns`).
 */
export function SignInSheet({ signIn }: { signIn: GuestSignIn }) {
  const [typed, setTyped] = useState(
    () => typedInSignIns.get(signIn.id) ?? { password: "", username: "" },
  );
  const { password, username } = typed;
  const type = (changed: Partial<typeof typed>) => {
    const next = { ...typed, ...changed };
    typedInSignIns.set(signIn.id, next);
    setTyped(next);
  };
  const { isPending, mutate } = useMutation({
    ...rpcClient.browser.answerSignIn.mutationOptions(),
    // An answered mutation is kept with what it sent, the password here.
    gcTime: 0,
  });
  const ids = useId();
  const cancel = () => {
    mutate({ credentials: null, id: signIn.id });
  };
  return (
    <div className="absolute inset-0 flex items-start justify-center bg-card p-6 pt-[12%]">
      <form
        className={cn(
          dialogSurface,
          "w-full max-w-sm space-y-4 rounded-xl bg-popover p-5",
        )}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            cancel();
          }
          pressDefaultOnReturn(event);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          mutate({ credentials: { password, username }, id: signIn.id });
        }}
      >
        <div className="space-y-1">
          <p className="font-medium break-words">
            {signIn.proxy
              ? `Sign in to the proxy at ${signIn.site}`
              : `Sign in to ${signIn.site}`}
          </p>
          {!signIn.trustworthy && (
            <p className="text-sm text-muted-foreground">
              Your connection to this site isn’t private, so someone could see
              what you type.
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-username`}>Username</Label>
          <Input
            autoComplete="username"
            autoFocus
            id={`${ids}-username`}
            onChange={(event) => {
              type({ username: event.target.value });
            }}
            spellCheck={false}
            value={username}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-password`}>Password</Label>
          <Input
            autoComplete="current-password"
            id={`${ids}-password`}
            onChange={(event) => {
              type({ password: event.target.value });
            }}
            type="password"
            value={password}
          />
        </div>
        <div className="flex justify-end gap-2">
          <CancelButton disabled={isPending} onClick={cancel} size="sm">
            Cancel
          </CancelButton>
          <DefaultButton
            variant="default"
            disabled={isPending}
            size="sm"
            type="submit"
          >
            Sign in
          </DefaultButton>
        </div>
      </form>
    </div>
  );
}

/** The oldest certificate pick a tab's page is waiting on, or null. */
export function useGuestCertificateRequest(
  targetId: BrowserTargetId | null,
): GuestCertificateRequest | null {
  const { data } = useQuery(
    rpcClient.browser.live.certificateRequests.experimental_liveOptions(),
  );
  return data?.find((request) => request.targetId === targetId) ?? null;
}

/**
 * What a site asking which certificate identifies the person puts over its
 * tab, the way a browser's certificate picker does. The first is picked to
 * start with; Cancel sends none. The site can ask while the person is
 * typing, so Return presses Continue only with the keyboard on it.
 */
export function CertificatePickerSheet({
  request,
}: {
  request: GuestCertificateRequest;
}) {
  const [picked, setPicked] = useState(
    request.certificates[0]?.fingerprint ?? "",
  );
  const { isPending, mutate } = useMutation(
    rpcClient.browser.answerCertificateRequest.mutationOptions(),
  );
  const ids = useId();
  const cancel = () => {
    mutate({ fingerprint: null, id: request.id });
  };
  return (
    <div className="absolute inset-0 bg-card">
      <div className="flex h-full items-start justify-center overflow-y-auto scroll-fade-y p-6 pt-[12%]">
        <form
          className={cn(
            dialogSurface,
            "w-full max-w-md space-y-4 rounded-xl bg-popover p-5",
          )}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              cancel();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            mutate({ fingerprint: picked, id: request.id });
          }}
        >
          <div className="space-y-1">
            <p className="font-medium break-words" id={`${ids}-title`}>
              Choose a certificate for {request.site}
            </p>
          </div>
          <RadioGroup
            aria-labelledby={`${ids}-title`}
            className="gap-1"
            onValueChange={setPicked}
            value={picked}
          >
            {request.certificates.map((certificate, index) => (
              <Label
                className="flex items-start gap-3 rounded-lg p-2 font-normal hover:bg-foreground/5"
                htmlFor={`${ids}-${String(index)}`}
                key={certificate.fingerprint}
              >
                <RadioGroupItem
                  autoFocus={certificate.fingerprint === picked}
                  className="mt-0.5"
                  id={`${ids}-${String(index)}`}
                  value={certificate.fingerprint}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-medium break-words">
                    {certificate.subject}
                  </span>
                  <span className="block text-xs break-words text-muted-foreground">
                    Issued by {certificate.issuer} · Expires{" "}
                    {new Date(
                      certificate.validExpiry * 1000,
                    ).toLocaleDateString(displayLocale, {
                      dateStyle: "medium",
                    })}
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          <div className="flex justify-end gap-2">
            <CancelButton disabled={isPending} onClick={cancel} size="sm">
              Cancel
            </CancelButton>
            <Button disabled={isPending || !picked} size="sm" type="submit">
              Continue
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Why a certificate was refused, from the error Chromium names it by. */
function certificateProblemOf(error: string): string {
  if (error.includes("DATE_INVALID")) {
    return "Its security certificate has expired or isn’t valid yet.";
  }
  if (error.includes("AUTHORITY_INVALID")) {
    return "Your computer doesn’t trust whoever issued its security certificate.";
  }
  if (error.includes("COMMON_NAME_INVALID")) {
    return "Its security certificate is for a different site.";
  }
  if (error.includes("REVOKED")) {
    return "Its security certificate was canceled by whoever issued it.";
  }
  return "Something is wrong with its security certificate.";
}

/**
 * What a tab shows in place of a page whose certificate was refused, the
 * way a browser warns before it: why, a way back, and behind Advanced, a
 * way through for someone who knows the site. Continuing trusts that
 * certificate for the site until the app quits.
 */
export function CertificateErrorNotice({
  error,
  onGoBack,
  targetId,
  url,
}: {
  /** The refusal as Chromium names it, `ERR_CERT_DATE_INVALID`. */
  error: string;
  onGoBack: () => void;
  targetId: BrowserTargetId;
  url: string;
}) {
  const [advanced, setAdvanced] = useState(false);
  const host = URL.parse(url)?.host ?? url;
  const { data, isPending, mutate } = useMutation(
    rpcClient.browser.continueDespiteCertificate.mutationOptions(),
  );
  return (
    <PageErrorLayout
      actions={[
        { children: "Go back", key: "back", onClick: onGoBack },
        {
          "aria-expanded": advanced,
          children: advanced ? "Hide advanced" : "Advanced",
          key: "advanced",
          onClick: () => {
            setAdvanced((open) => !open);
          },
        },
      ]}
      heading="Your connection isn’t private"
      icon={WarningIcon}
      isWarning
      more={
        advanced && (
          <div className="mt-4 w-full space-y-3 border-t pt-4 text-muted-foreground">
            <p>Instrument can’t confirm this is really {host}.</p>
            <p className="font-mono text-xs">
              NET::{error.replace(/^net::/, "")}
            </p>
            <Button
              className="h-auto p-0 text-destructive"
              disabled={isPending}
              onClick={() => {
                mutate({ targetId, url });
              }}
              variant="link"
            >
              Continue to {host} (unsafe)
            </Button>
            <p>Continuing trusts this site’s certificate until you quit.</p>
            {data?.continued === false && <p>Reload the page and try again.</p>}
          </div>
        )
      }
    >
      <p>
        Someone might be pretending to be{" "}
        <span className="font-medium text-foreground">{host}</span> to steal
        what you send it, like passwords, messages or card numbers.
      </p>
      <p className="text-foreground">{certificateProblemOf(error)}</p>
    </PageErrorLayout>
  );
}
