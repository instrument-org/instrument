#import <Foundation/Foundation.h>

/// Saves a `Notice` record named `name` with string `fields` to the person's
/// private CloudKit database, over any of the same name, and answers once:
/// `saved`, `unavailable` when this build may not use CloudKit, or `error`.
void InstrumentSaveNotice(NSString *name, NSDictionary<NSString *, NSString *> *fields,
                          void (^done)(NSDictionary *result));

/// Deletes the record named `name`, answering as `InstrumentSaveNotice` does.
/// One already gone counts as `saved`.
void InstrumentDeleteNotice(NSString *name, void (^done)(NSDictionary *result));
