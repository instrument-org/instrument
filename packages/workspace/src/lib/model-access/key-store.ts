import { type KeyFileName, type WorkspaceConfig } from "../../types";

type KeyFiles = NonNullable<WorkspaceConfig["keyFiles"]>;

/**
 * A key file the host keeps in memory and main seals (`keyFiles`): read
 * once at launch, then answered from memory, each change written whole in
 * the order it was made. The fields this build doesn't know are written
 * back as they were read.
 */
export interface KeyStore<Shape extends object> {
  get<Key extends keyof Shape>(key: Key): Shape[Key];
  /** Reads the file through main, in place of what the store had. */
  load(keyFiles: KeyFiles | undefined): Promise<void>;
  /** Called after every change, and after each load. */
  onDidAnyChange(listener: () => void): void;
  set<Key extends keyof Shape>(key: Key, value: Shape[Key]): void;
}

/**
 * Opens the key file `file`, read with `parse`. A file that can't be
 * unsealed, or that `parse` refuses, reads as `fallback()`, as main's
 * stores did, and a change writes over it (main keeps a copy of one it
 * couldn't unseal). A file main couldn't read at all also reads as
 * `fallback()`, and is never written over.
 */
export function keyStore<Shape extends object>({
  fallback,
  file,
  log,
  parse,
}: {
  fallback: () => Shape;
  file: KeyFileName;
  log: Pick<Console, "error">;
  parse: (json: unknown) => Shape;
}): KeyStore<Shape> {
  let files: KeyFiles | undefined;
  let readFailed = false;
  let read: Record<string, unknown> = {};
  let value = fallback();
  let writes: Promise<unknown> = Promise.resolve();
  const listeners: (() => void)[] = [];
  const changed = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get: (key) => value[key],
    load: async (keyFiles) => {
      files = keyFiles;
      readFailed = false;
      read = {};
      value = fallback();
      let answer: Awaited<ReturnType<KeyFiles["read"]>> | undefined;
      try {
        answer = await keyFiles?.read(file);
      } catch (error) {
        readFailed = true;
        log.error(`Couldn't read the key file ${file}`, error);
      }
      if (answer?.kind === "read") {
        try {
          const json: unknown = JSON.parse(answer.json);
          value = parse(json);
          if (typeof json === "object" && json !== null) {
            read = { ...json };
          }
        } catch {
          // What it holds is never logged.
          log.error(`The key file ${file} isn't JSON this build reads`);
        }
      }
      changed();
    },
    onDidAnyChange: (listener) => {
      listeners.push(listener);
    },
    set: (key, next) => {
      value = { ...value, [key]: next };
      changed();
      if (readFailed || !files) {
        return;
      }
      const into = files;
      const json = JSON.stringify({ ...read, ...value });
      writes = writes
        .then(() => into.write(file, json))
        .catch((error: unknown) => {
          log.error(`Couldn't save the key file ${file}`, error);
        });
    },
  };
}
