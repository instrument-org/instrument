// Saves the notices a phone shows to the person's own CloudKit database. The
// iPhone app subscribes to them with a visible alert, so Apple's servers
// carry the news and nothing of ours is in between. The record type is in
// schema.ckdb beside this file.

#import "notice.h"

#import <CloudKit/CloudKit.h>
#import <Security/Security.h>
#include <dlfcn.h>

static NSString *const CONTAINER = @"iCloud.com.oldhabit.instrument";

/// How long a save keeps trying: news much older than this is not news.
static const NSTimeInterval GIVE_UP_SECONDS = 10 * 60;

/// Whether the running app is signed for the container. CloudKit raises an
/// exception, which would end the app, when it is asked for one that is not.
static BOOL isEntitled(void) {
  SecTaskRef task = SecTaskCreateFromSelf(NULL);
  if (task == NULL) {
    return NO;
  }
  id containers = CFBridgingRelease(SecTaskCopyValueForEntitlement(
      task, CFSTR("com.apple.developer.icloud-container-identifiers"), NULL));
  CFRelease(task);
  return [containers isKindOfClass:NSArray.class] && [containers containsObject:CONTAINER];
}

/// Loaded at the first notice rather than linked, so an app that never sends
/// one does not load CloudKit as it starts. Its classes are looked up by name
/// for the same reason.
static BOOL loadCloudKit(void) {
  static BOOL loaded;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    loaded = isEntitled() &&
             dlopen("/System/Library/Frameworks/CloudKit.framework/CloudKit", RTLD_LAZY) != NULL;
  });
  return loaded;
}

/// Saves or deletes in the person's private database, now rather than when
/// the system next finds it convenient.
static void modify(NSArray<CKRecord *> *save, NSArray<CKRecordID *> *remove,
                   void (^done)(NSDictionary *result)) {
  CKModifyRecordsOperation *operation =
      [[NSClassFromString(@"CKModifyRecordsOperation") alloc] initWithRecordsToSave:save
                                                                  recordIDsToDelete:remove];
  // The name may hold an older notice, which this one replaces whole.
  operation.savePolicy = CKRecordSaveAllKeys;
  CKOperationConfiguration *configuration =
      [[NSClassFromString(@"CKOperationConfiguration") alloc] init];
  configuration.qualityOfService = NSQualityOfServiceUserInitiated;
  configuration.timeoutIntervalForResource = GIVE_UP_SECONDS;
  operation.configuration = configuration;
  operation.modifyRecordsCompletionBlock =
      ^(NSArray<CKRecord *> *saved, NSArray<CKRecordID *> *deleted, NSError *error) {
        done(error == nil ? @{@"saved" : @YES}
                          : @{@"error" : [NSString stringWithFormat:@"%@ (%ld)",
                                                                    error.localizedDescription,
                                                                    (long)error.code]});
      };
  CKContainer *container =
      [NSClassFromString(@"CKContainer") containerWithIdentifier:CONTAINER];
  [container.privateCloudDatabase addOperation:operation];
}

void InstrumentSaveNotice(NSString *name, NSDictionary<NSString *, NSString *> *fields,
                          void (^done)(NSDictionary *result)) {
  if (!loadCloudKit()) {
    done(@{@"unavailable" : @YES});
    return;
  }
  CKRecordID *recordID = [[NSClassFromString(@"CKRecordID") alloc] initWithRecordName:name];
  CKRecord *record = [[NSClassFromString(@"CKRecord") alloc] initWithRecordType:@"Notice"
                                                                       recordID:recordID];
  [fields enumerateKeysAndObjectsUsingBlock:^(NSString *key, NSString *value, BOOL *stop) {
    record[key] = value;
  }];
  modify(@[ record ], nil, done);
}

void InstrumentDeleteNotice(NSString *name, void (^done)(NSDictionary *result)) {
  if (!loadCloudKit()) {
    done(@{@"unavailable" : @YES});
    return;
  }
  modify(nil, @[ [[NSClassFromString(@"CKRecordID") alloc] initWithRecordName:name] ], done);
}
