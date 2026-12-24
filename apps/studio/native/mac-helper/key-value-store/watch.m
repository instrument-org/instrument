// Hears what the person's other devices set in the app's iCloud key-value
// store. The iPhone app sets a value there beside each turn it asks a computer
// for, and the app times it against the same request in the workspace's folder
// (phone-request-timing.ts). Nothing here writes to the store.

#import "watch.h"

#import <Security/Security.h>

BOOL InstrumentMayUseKeyValueStore(void) {
  SecTaskRef task = SecTaskCreateFromSelf(NULL);
  if (task == NULL) {
    return NO;
  }
  id store = CFBridgingRelease(SecTaskCopyValueForEntitlement(
      task, CFSTR("com.apple.developer.ubiquity-kvstore-identifier"), NULL));
  CFRelease(task);
  return [store isKindOfClass:NSString.class];
}

/// The values JSON can carry: the store can also hold dates and data.
static NSDictionary *jsonValues(NSDictionary<NSString *, id> *values) {
  NSMutableDictionary *kept = [NSMutableDictionary dictionary];
  [values enumerateKeysAndObjectsUsingBlock:^(NSString *key, id value, BOOL *stop) {
    if ([NSJSONSerialization isValidJSONObject:@[ value ]]) {
      kept[key] = value;
    }
  }];
  return kept;
}

id InstrumentWatchKeyValueStore(void (^heard)(NSString *kind,
                                              NSDictionary<NSString *, id> *values)) {
  // On the main queue, so none is heard once the observer is removed there.
  id observer = [NSNotificationCenter.defaultCenter
      addObserverForName:NSUbiquitousKeyValueStoreDidChangeExternallyNotification
                  object:nil
                   queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification *notification) {
                NSUbiquitousKeyValueStore *store = NSUbiquitousKeyValueStore.defaultStore;
                NSArray<NSString *> *keys =
                    notification.userInfo[NSUbiquitousKeyValueStoreChangedKeysKey];
                NSMutableDictionary *values = [NSMutableDictionary dictionary];
                for (NSString *key in keys) {
                  values[key] = [store objectForKey:key];
                }
                heard(@"changed", jsonValues(values));
              }];
  // Off the caller's thread, since opening the store can wait on the system.
  // `synchronize` has the system ask iCloud for changes from now on.
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    NSUbiquitousKeyValueStore *store = NSUbiquitousKeyValueStore.defaultStore;
    [store synchronize];
    heard(@"held", jsonValues(store.dictionaryRepresentation));
  });
  return observer;
}
