// instrument-records-copier: the launcher of the process that copies a
// workspace's records between this computer and the workspace folder
// (packages/workspace/src/lib/local-records/copier-main.ts).
//
//   instrument-records-copier run <program> [args...]
//   instrument-records-copier download <file>...
//
// `run` turns off downloading on read for this process and every process it
// starts, then execs the program: a read of a file a cloud service keeps by
// name only (iCloud Drive's "dataless" files) then fails at once with
// EDEADLK, leaving the file where it is, rather than waiting in the kernel
// for a download a stuck service never makes. The copier runs the app's own
// binary as Node through it.
//
// `download` asks the service to download each file, without reading it, and
// answers at once: the copier looks again once the file is here. Exits 1
// when any request was refused, naming each on stderr.

#import <Foundation/Foundation.h>
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>

static int run(char **argv) {
  if (setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES,
                     IOPOL_SCOPE_PROCESS,
                     IOPOL_MATERIALIZE_DATALESS_FILES_OFF) != 0) {
    perror("instrument-records-copier: setiopolicy_np");
    return 126;
  }
  execv(argv[2], argv + 2);
  fprintf(stderr, "instrument-records-copier: %s: %s\n", argv[2],
          strerror(errno));
  return 127;
}

static int download(int argc, char **argv) {
  int refused = 0;
  @autoreleasepool {
    NSFileManager *files = [NSFileManager defaultManager];
    for (int i = 2; i < argc; i++) {
      NSURL *url =
          [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[i]]];
      NSError *error = nil;
      if (![files startDownloadingUbiquitousItemAtURL:url error:&error]) {
        fprintf(stderr, "instrument-records-copier: %s: %s\n", argv[i],
                error.localizedDescription.UTF8String);
        refused = 1;
      }
    }
  }
  return refused;
}

int main(int argc, char **argv) {
  if (argc >= 3 && strcmp(argv[1], "run") == 0) {
    return run(argv);
  }
  if (argc >= 2 && strcmp(argv[1], "download") == 0) {
    return download(argc, argv);
  }
  fprintf(stderr, "usage: instrument-records-copier run <program> [args...]\n"
                  "       instrument-records-copier download <file>...\n");
  return 2;
}
