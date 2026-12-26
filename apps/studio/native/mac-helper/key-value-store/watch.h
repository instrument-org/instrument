#import <Foundation/Foundation.h>

/// Whether the running app is signed for an iCloud key-value store. A build
/// that is not (a development run, a preview) must not open one: it gets a
/// store that keeps nothing, and an error in the system's log.
BOOL InstrumentMayUseKeyValueStore(void);

/// Reads the app's iCloud key-value store and hears each change another of
/// the person's devices makes to it. `heard` is called with kind `held` and
/// everything in the store once it is read, and with kind `changed` and the
/// keys that changed at each change, on any thread. Answers the observer,
/// which the caller removes on the main thread to stop hearing.
id InstrumentWatchKeyValueStore(void (^heard)(NSString *kind,
                                              NSDictionary<NSString *, id> *values));
