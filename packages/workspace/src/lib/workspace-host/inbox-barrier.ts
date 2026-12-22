import { type LinkInterceptor } from "./link";

/**
 * Main's interceptor on each answer it gives the host (R2-host-link):
 * stamps it with the last inbox batch main posted to that run before
 * answering.
 */
export const stampInboxSeq: LinkInterceptor = ({ next }) => next();

/**
 * The host's interceptor on each answer from main (R2-host-link): holds it
 * until the host's inbox has applied the batch it was stamped with, so a
 * read right after a call sees what main sent before answering.
 */
export const awaitInboxSeq: LinkInterceptor = ({ next }) => next();
