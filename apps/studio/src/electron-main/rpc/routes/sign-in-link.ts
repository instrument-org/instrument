import {
  copySignInLink,
  SignInLinkProviderSchema,
} from "@/electron-main/lib/sign-in-links";
import { base } from "@/electron-main/rpc/base";
import { z } from "zod";

/** Copies the page a sign-in waiting in the browser opened, for another browser or profile. */
const copy = base
  .input(z.object({ provider: SignInLinkProviderSchema }))
  .handler(({ input }) => copySignInLink(input.provider));

export const signInLink = { copy };
