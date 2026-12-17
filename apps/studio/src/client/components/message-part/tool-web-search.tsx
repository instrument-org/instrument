import { modelDisplayName } from "@instrument-org/ai-gateway/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  readWebSearchResults,
  type SessionMessagePart,
  toolLabel,
} from "@instrument-org/workspace/client";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { type PlanRefusal } from "@instrument-org/shared";

import { openLogin } from "@/client/atoms/login-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import {
  type NoticeAction,
  nextStepFor,
  refusalNotice,
} from "@/client/lib/billing";
import {
  openAccount,
  openPlans,
  openWebsitePage,
} from "@/client/lib/billing-website";
import { feedbackReport } from "@/client/lib/problem-reports";

import { formatDuration } from "../../lib/format-time";
import { UNTRUSTED_FILE_IMAGE_KINDS } from "../../lib/image-policy";
import { AIProviderIcon } from "../ai-provider-icon";
import { SessionMarkdown } from "../session-markdown";
import { SourceLink } from "../source-link";
import { Button } from "../ui/button";
import { isActiveToolPart } from "./tool-call-utils";
import { ToolCapabilityFailure } from "./tool-capability-failure";
import { ToolCard, ToolCardEmpty, ToolCardHeader } from "./tool-card";

type WebSearchPart = Extract<
  SessionMessagePart.ToolPart,
  { type: "tool-web_search" }
>;

// An excerpt is a passage of somebody else's page, so its headings are sized
// down to sit inside the card rather than compete with the conversation.
const EXCERPT_PROSE =
  "w-full prose-headings:my-1 prose-headings:font-medium prose-p:my-1";

// Keyed by the failure the tool reported, including `no-web-search-model` from
// transcripts recorded before the search backends were named apart.
const PROVIDER_GUARDS: Record<string, string> = {
  "no-search-backend": `Sign up for ${APP_NAME} or add an AI provider that supports web search.`,
  "no-web-search-model": `Sign up for ${APP_NAME} or add an AI provider that supports web search.`,
  "not-authenticated": `Sign in to ${APP_NAME} to use web search.`,
  "payment-required": `Add credits to your ${APP_NAME} account to keep searching the web.`,
};

export function ToolWebSearch({
  onRetry,
  part,
}: {
  onRetry: (prompt: string) => void;
  part: WebSearchPart;
}) {
  if (!part.input) {
    return <ToolCardEmpty message="The query has not arrived yet." />;
  }

  const results =
    part.state === "output-available" && part.output.state === "success"
      ? readWebSearchResults(part.output)
      : null;
  const failureOutput =
    part.state === "output-available" && part.output.state === "failure"
      ? part.output
      : null;
  const searching =
    isActiveToolPart(part) ||
    (part.state === "output-available" && part.preliminary === true);
  const hasSearchContent =
    results !== null &&
    (results.sources.length > 0 ||
      (results.kind === "summary" && results.text.trim().length > 0));
  const query = typeof part.input.query === "string" ? part.input.query : "";

  return (
    <ToolCard>
      <ToolCardHeader className="flex flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <p className="min-w-0 truncate text-xs font-medium text-foreground/80">
            {query || toolLabel("web_search")}
          </p>
        </div>
        <SearchFacts part={part} results={results} searching={searching} />
      </ToolCardHeader>

      {failureOutput?.platformRefusal && (
        <SearchLimit
          errorMessage={failureOutput.errorMessage}
          refusal={failureOutput.platformRefusal}
          refusedAt={partEndedAt(part) ?? part.metadata.createdAt.getTime()}
        />
      )}

      {failureOutput && !failureOutput.platformRefusal && (
        <ToolCapabilityFailure
          capabilityLabel="web search"
          errorMessage={failureOutput.errorMessage}
          onRetry={onRetry}
          providerGuardDescription={PROVIDER_GUARDS[failureOutput.errorType]}
          responseBody={failureOutput.responseBody}
          retryMessage={`I added a web search provider. Retry searching for "${query}"`}
        />
      )}

      {!failureOutput && !hasSearchContent && !searching && (
        <p className="px-4 py-3 text-sm text-muted-foreground italic">
          The search returned nothing.
        </p>
      )}

      {/* A summary and an excerpt are both somebody else's page, so their
          markdown gets embedded images only: an `<img>` naming a host is
          fetched the moment the card renders. `hideImages` drops the rest
          outright rather than standing chips in for them; a scraped page
          carries logos and tracker pixels by the dozen, and the page itself
          is a click away through its source link. Drawn whole: the row this
          card sits behind is already the disclosure, so a second one inside
          it only asks for another click. */}
      {results && hasSearchContent && (
        <div className="px-4 py-3">
          {results.kind === "summary" ? (
            <>
              <SessionMarkdown
                className="w-full"
                hideImages
                imageKinds={UNTRUSTED_FILE_IMAGE_KINDS}
                markdown={results.text}
              />

              {!searching && results.sources.length > 0 && (
                <div className="mt-4 space-y-2 border-t border-border pt-3">
                  {results.sources.map((source, index) => (
                    <SourceLink
                      key={index}
                      title={source.title}
                      url={source.url}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-y-4">
              {results.sources.map((source, index) => (
                <div className="flex min-w-0 flex-col gap-y-1.5" key={index}>
                  <SourceLink title={source.title} url={source.url} />
                  <SessionMarkdown
                    className={EXCERPT_PROSE}
                    hideImages
                    imageKinds={UNTRUSTED_FILE_IMAGE_KINDS}
                    markdown={source.text}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </ToolCard>
  );
}

/**
 * A search the account's plan kept from our endpoint, whose stand-in failed
 * too: why, and the plan's way past it while the limit lasts.
 */
function SearchLimit({
  errorMessage,
  refusal,
  refusedAt,
}: {
  errorMessage: string;
  refusal: PlanRefusal;
  refusedAt: number;
}) {
  const { data: status, dataUpdatedAt } = useBillingStatus();
  const now = new Date();
  const notice = refusalNotice({
    blocked: "search",
    now,
    refusal,
    refusedAt: new Date(refusedAt),
    status,
    statusReadAt: dataUpdatedAt,
  });
  const step =
    notice?.kind === "blocked"
      ? nextStepFor(
          { blocked: "search", notice, otherModelCan: false, status },
          now,
        )
      : undefined;
  const action = step?.action;
  return (
    <div className="px-4 py-3">
      <p className="text-sm text-muted-foreground">{errorMessage}</p>
      {step && (
        <p className="mt-2 text-sm text-foreground">
          {[step.title, step.line].filter(Boolean).join(" ")}
        </p>
      )}
      {action && action.kind !== "continue" && (
        <Button
          className="mt-3"
          onClick={() => {
            actOnSearchLimit(action);
          }}
          size="sm"
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}

function actOnSearchLimit(action: NoticeAction) {
  switch (action.kind) {
    case "choose-plan":
    case "start-trial":
    case "upgrade": {
      openPlans(action.plan, { isTrial: action.kind === "start-trial" });
      break;
    }
    case "contact": {
      openReportDialog(
        feedbackReport({ surface: "usage-limit", tag: "other" }),
      );
      break;
    }
    case "continue": {
      break;
    }
    case "sign-in": {
      openLogin({ instrumentOnly: true, reason: "search" });
      break;
    }
    case "update-card": {
      openAccount();
      break;
    }
    case "website": {
      if (action.page) {
        openWebsitePage(action.page, action.plan);
      }
      break;
    }
    default: {
      action.kind satisfies never;
    }
  }
}

function partEndedAt(part: WebSearchPart): number | undefined {
  const endedAt: unknown = (part.metadata as { endedAt?: unknown }).endedAt;
  return endedAt instanceof Date ? endedAt.getTime() : undefined;
}

/**
 * What the search was, in the terms the image card already uses: the model
 * that ran it where a model did, then how many pages it came back with and
 * how long it took. Nothing from the backend's own accounting, which is
 * ours to watch and not the reader's.
 */
function SearchFacts({
  part,
  results,
  searching,
}: {
  part: WebSearchPart;
  results: null | ReturnType<typeof readWebSearchResults>;
  searching: boolean;
}) {
  const facts: string[] = [];
  if (results && results.sources.length > 0) {
    facts.push(
      `${String(results.sources.length)} ${results.sources.length === 1 ? "source" : "sources"}`,
    );
  }
  const endedAt = partEndedAt(part);
  if (!searching && endedAt) {
    facts.push(formatDuration(endedAt - part.metadata.createdAt.getTime()));
  }
  const summary = results?.kind === "summary" ? results : undefined;
  const modelId = summary?.modelIdServed ?? summary?.modelId;
  const modelName = modelId && modelDisplayName(modelId);

  if (!searching && !modelName && facts.length === 0) {
    return null;
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {searching && <span>Searching the web…</span>}
      {modelName && (
        <span className="inline-flex items-center gap-1 rounded-full bg-background/60 px-2 py-0.5">
          {summary?.provider && (
            <AIProviderIcon
              className="size-3 shrink-0 opacity-70"
              displayName={summary.provider.displayName}
              showTooltip
              type={summary.provider.type}
            />
          )}
          <span className="font-medium text-foreground/80">{modelName}</span>
        </span>
      )}
      {facts.map((fact) => (
        <span key={fact}>{fact}</span>
      ))}
    </div>
  );
}
