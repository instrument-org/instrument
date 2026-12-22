import { ExternalLink } from "@/client/components/external-link";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/client/components/ui/accordion";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { LockIcon } from "@phosphor-icons/react/Lock";
import { type ReactNode, useId } from "react";

import { ConnectOpenRouter } from "./connect-openrouter";
import { OTHER_SERVER } from "./provider-words";
import { type AddProviderPage } from "./use-add-provider";

/**
 * What one provider asks for: a key, a server's address, or OpenRouter's
 * browser connect, with the rest under Advanced, and under them why it was
 * turned down.
 */
export function AddProviderFields({
  onOtherServer,
  page,
}: {
  /** To the page that adds a server by its address. */
  onOtherServer: () => void;
  page: AddProviderPage;
}) {
  const { api, name, requiresAPIKey, type, url } = page.provider;
  const isServer = type === "openai-compatible";
  const connectsInBrowser = !page.isPasting;
  const asksName = isServer || page.isAddedAlready;

  const nameField = (
    <Field
      description={
        page.isAddedAlready && !isServer
          ? `Name this one so you can tell your ${name} accounts apart.`
          : undefined
      }
      label="Name"
    >
      {(id) => (
        <Input
          // The one field to fill in first, on the page opened to fill it.
          autoFocus={asksName}
          id={id}
          onChange={(event) => {
            page.setDisplayName(event.target.value);
          }}
          placeholder={isServer ? "E.g. My server" : `E.g. My ${name}`}
          spellCheck={false}
          value={page.displayName}
        />
      )}
    </Field>
  );
  const addressField = (label: string, end?: ReactNode) => (
    <Field end={end} label={label}>
      {(id) => (
        <Input
          className="font-mono"
          id={id}
          onChange={(event) => {
            page.setAddress(event.target.value);
          }}
          placeholder={api.defaultBaseURL || "E.g. http://localhost:1234/v1"}
          spellCheck={false}
          value={page.address}
        />
      )}
    </Field>
  );
  const keyField = (
    <Field
      description={
        <span className="flex items-center gap-1.5">
          <LockIcon className="size-3.5 shrink-0" />
          Your API key is encrypted and stored on your device
        </span>
      }
      descriptionAfter
      end={
        api.keyURL && (
          <ExternalLink className={FIELD_LINK} href={api.keyURL}>
            Get an API key
          </ExternalLink>
        )
      }
      label={isServer ? "API key (optional)" : "API key"}
    >
      {(id) => (
        <Input
          autoFocus={!asksName}
          className="font-mono"
          data-secret-field=""
          id={id}
          onChange={(event) => {
            page.setApiKey(event.target.value);
          }}
          placeholder={isServer ? undefined : `${api.keyFormat ?? ""}...xyz123`}
          spellCheck={false}
          type="text"
          value={page.apiKey}
        />
      )}
    </Field>
  );

  return (
    <div className="mt-5 flex flex-col gap-5">
      {asksName && nameField}
      {isServer && addressField("Address")}
      {!requiresAPIKey &&
        addressField(
          "Address",
          <ExternalLink className={FIELD_LINK} href={url}>
            Learn more
          </ExternalLink>,
        )}
      {connectsInBrowser ? (
        <div className="flex flex-col gap-3">
          <ConnectOpenRouter
            baseURL={page.baseURL}
            displayName={page.nameToSave}
            onConnected={(id) => {
              void page.finish(id);
            }}
            onFailed={page.fail}
          />
          <button
            className="self-center text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={page.pasteInstead}
            type="button"
          >
            Paste a key instead
          </button>
        </div>
      ) : (
        requiresAPIKey && keyField
      )}

      {page.error && (
        <Alert variant="destructive">
          <AlertDescription className="gap-2 text-foreground">
            {page.error.message}
            {page.error.canAddAnyway && (
              <Button
                onClick={() => {
                  void page.add({ isUnchecked: true });
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                Add anyway
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {!isServer && !(page.isAddedAlready && !requiresAPIKey) && (
        <Accordion className="-my-2" collapsible type="single">
          <AccordionItem className="border-b-0" value="advanced">
            <AccordionTrigger className="justify-start gap-1.5 py-2 text-xs font-normal text-muted-foreground">
              Advanced
            </AccordionTrigger>
            <AccordionContent className="flex flex-col gap-5 pt-2">
              {!page.isAddedAlready && nameField}
              {requiresAPIKey && (
                <>
                  {addressField("Base URL")}
                  <p className="-mt-3 text-xs text-muted-foreground">
                    Only change this if you know what you’re doing. To add a
                    server of your own, use{" "}
                    <Button
                      onClick={onOtherServer}
                      type="button"
                      variant="inline-link"
                    >
                      {OTHER_SERVER}
                    </Button>
                    .
                  </p>
                </>
              )}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  );
}

const FIELD_LINK =
  "text-[13px] font-normal text-brand-text underline underline-offset-2 decoration-brand-text/40 hover:decoration-brand-text";

/** A field under its label, with a link across from the label. */
export function Field({
  children,
  description,
  descriptionAfter = false,
  end,
  label,
}: {
  children: (id: string) => ReactNode;
  description?: ReactNode;
  /** Under the field rather than between it and its label. */
  descriptionAfter?: boolean;
  end?: ReactNode;
  label: string;
}) {
  const id = useId();
  const line = description && (
    <div className="text-[13px] text-muted-foreground">{description}</div>
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <Label htmlFor={id}>{label}</Label>
        {end}
      </div>
      {!descriptionAfter && line}
      {children(id)}
      {descriptionAfter && line}
    </div>
  );
}
