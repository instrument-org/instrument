import { type MainClient } from "./main-contract";
import { notServedYet } from "./not-served-yet";

/**
 * Sets up the host process itself before the workspace starts in it
 * (H2-process-setup): the PATH programs run with, from main; the AI SDK's
 * warning logger; the proxy dispatcher, which asks main for each route;
 * the html-to-markdown worker; and the finder of installed apps, which asks
 * main.
 */
export const setUpHostProcess: (main: MainClient) => Promise<void> =
  notServedYet("processSetup");
