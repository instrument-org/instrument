// The in-process half of the Mac bridge, loaded by Instrument's main process
// as instrument-mac.node. It answers what macOS keys to the app itself, where
// a helper process would be asked about the wrong app: notification
// permission belongs to the bundle that shows the notification, and location
// permission to the bundle whose pages use it. It also
// answers what the file browser asks of every folder it lists, and what Open
// With asks of Launch Services, which come too often to start a process for.
//
// Every function but `isDataless`, a single stat answered at once,
// `isOnActiveSpace`, `setWakeOnlyAreas`, `followSwipes` and `refuseSwipe`, which
// AppKit answers at once, and `watchPresses` and `watchSwipes`, which call back
// for as long as the app runs, returns a
// Promise of JSON text, built by `answer`. Adding one
// is a block in `FUNCTIONS` that calls `done` with a dictionary (or an
// `error` string); main parses it in mac-native.ts, which is where its type
// lives. Node-API is ABI-stable, so one build serves every Electron version.

#import <AppKit/AppKit.h>
#import <CoreLocation/CoreLocation.h>
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include "../cloudkit/notice.h"
#import "swipe.h"
#include <math.h>
#include <node_api.h>
#include <objc/message.h>
#include <objc/runtime.h>
#include <stdio.h>
#include <sys/clonefile.h>
#include <sys/fsgetpath.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <unistd.h>

typedef void (^Done)(NSDictionary *result);
typedef void (^Work)(Done done);

/// A value as JSON text the caller frees, or NULL for one JSON has no form for
/// (a NaN, a date): NSJSONSerialization raises an exception on those, which
/// ends the app, so everything this file writes goes through here.
static char *jsonText(NSDictionary *value) {
  if (value == nil || ![NSJSONSerialization isValidJSONObject:value]) {
    return NULL;
  }
  NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:nil];
  return data == nil ? NULL : strndup(data.bytes, data.length);
}

/// Resolves the promise on the JS thread with the JSON the work produced.
static void settle(napi_env env, napi_value js_callback, void *context, void *data) {
  napi_deferred deferred = context;
  char *json = data;
  if (env != NULL) {
    napi_value text;
    napi_create_string_utf8(env, json, NAPI_AUTO_LENGTH, &text);
    napi_resolve_deferred(env, deferred, text);
  }
  free(json);
}

/// Runs `work` off the JS thread and hands back a Promise of its JSON.
static napi_value answer(napi_env env, Work work) {
  napi_deferred deferred;
  napi_value promise;
  napi_create_promise(env, &deferred, &promise);
  napi_value name;
  napi_create_string_utf8(env, "instrument-mac", NAPI_AUTO_LENGTH, &name);
  napi_threadsafe_function tsfn;
  napi_create_threadsafe_function(env, NULL, NULL, name, 0, 1, NULL, NULL, deferred, settle,
                                  &tsfn);
  work(^(NSDictionary *result) {
    char *text = jsonText(result) ?: strdup("{\"error\":\"could not encode the answer\"}");
    // An answer that comes as the app quits finds the environment gone. The
    // call then gives up this thread's hold itself, which can free `tsfn`, so
    // releasing it as well would abort the process.
    if (napi_call_threadsafe_function(tsfn, text, napi_tsfn_blocking) != napi_ok) {
      free(text);
      return;
    }
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  });
  return promise;
}

static NSString *authorizationName(UNAuthorizationStatus status) {
  switch (status) {
    case UNAuthorizationStatusAuthorized:
      return @"allowed";
    case UNAuthorizationStatusDenied:
      return @"denied";
    case UNAuthorizationStatusProvisional:
      return @"provisional";
    case UNAuthorizationStatusNotDetermined:
      return @"not-asked";
    default:
      return @"unknown";
  }
}

/// Apple's notification center exists only for an app bundle; anywhere
/// else (plain node, a test) asking for it raises an exception that ends the
/// process, so every caller checks first.
static BOOL inAppBundle(void) {
  return NSBundle.mainBundle.bundleIdentifier != nil &&
         [NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"];
}

/// Whether macOS lets the app show notifications, and how they arrive.
static napi_value notificationStatus(napi_env env, napi_callback_info info) {
  return answer(env, ^(Done done) {
    if (!inAppBundle()) {
      done(@{@"status" : @"unsupported"});
      return;
    }
    [UNUserNotificationCenter.currentNotificationCenter
        getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
          done(@{
            @"status" : authorizationName(settings.authorizationStatus),
            // @YES and @NO, not @(a == b): a boxed comparison is a number,
            // and JSON would carry it as 0 or 1.
            @"alerts" : settings.alertSetting == UNNotificationSettingEnabled ? @YES : @NO,
            @"sounds" : settings.soundSetting == UNNotificationSettingEnabled ? @YES : @NO,
          });
        }];
  });
}

/// Asks macOS for permission now: the system's prompt the first time,
/// nothing after the user has answered it.
static napi_value requestNotifications(napi_env env, napi_callback_info info) {
  return answer(env, ^(Done done) {
    if (!inAppBundle()) {
      done(@{@"error" : @"notifications are only for the app itself, not a process outside it"});
      return;
    }
    UNAuthorizationOptions options =
        UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge;
    [UNUserNotificationCenter.currentNotificationCenter
        requestAuthorizationWithOptions:options
                      completionHandler:^(BOOL granted, NSError *error) {
                        if (error != nil) {
                          done(@{@"error" : error.localizedDescription});
                        } else {
                          done(@{@"granted" : @(granted)});
                        }
                      }];
  });
}

/// The identifier macOS files this app's settings under, notifications
/// included: the build's own in a packaged app, Electron's in a dev run.
static napi_value bundleIdentifier(napi_env env, napi_callback_info info) {
  return answer(env, ^(Done done) {
    NSString *identifier = NSBundle.mainBundle.bundleIdentifier;
    done(identifier != nil ? @{@"bundleId" : identifier} : @{});
  });
}

/// The call's string arguments, in order; nil for one that is not a string.
static NSArray *stringArguments(napi_env env, napi_callback_info info, size_t count) {
  napi_value argv[5];
  size_t argc = count < 5 ? count : 5;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSMutableArray *strings = [NSMutableArray array];
  for (size_t i = 0; i < argc; i++) {
    size_t length = 0;
    if (napi_get_value_string_utf8(env, argv[i], NULL, 0, &length) != napi_ok) {
      [strings addObject:NSNull.null];
      continue;
    }
    char *buffer = malloc(length + 1);
    napi_get_value_string_utf8(env, argv[i], buffer, length + 1, &length);
    [strings addObject:[NSString stringWithUTF8String:buffer] ?: (id)NSNull.null];
    free(buffer);
  }
  return strings;
}

/// One question to macOS about the computer's location, alive until it is
/// answered: the manager holds its delegate weakly.
@interface InstrumentLocationQuestion : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, copy) Done done;
@property(nonatomic) BOOL asks;
@property(nonatomic, strong) InstrumentLocationQuestion *untilAnswered;
@end

@implementation InstrumentLocationQuestion
- (void)answer:(NSString *)status {
  self.done(@{@"status" : status});
  self.done = nil;
  self.untilAnswered = nil;
}

/// Told the standing answer once the manager is made, then each change to it.
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  if (self.done == nil) {
    return;
  }
  if (manager.authorizationStatus != kCLAuthorizationStatusNotDetermined) {
    [self answer:manager.authorizationStatus == kCLAuthorizationStatusAuthorizedAlways ? @"allowed"
                                                                                       : @"denied"];
  } else if (self.asks) {
    [manager requestWhenInUseAuthorization];
  } else {
    [self answer:@"not-asked"];
  }
}
@end

/// Whether macOS lets the app use the computer's location, asked for first
/// when nobody has answered and the argument is `request`: Chromium waits for
/// that answer and never asks for it, so a page's own request would go
/// nowhere. `denied` too while Location Services is off for the whole Mac.
/// macOS shows no prompt for an app whose Info.plist gives no reason, so there
/// the answer is an error.
static napi_value locationAccess(napi_env env, napi_callback_info info) {
  BOOL asks = [stringArguments(env, info, 1).firstObject isEqual:@"request"];
  return answer(env, ^(Done done) {
    if (!inAppBundle() ||
        [NSBundle.mainBundle objectForInfoDictionaryKey:@"NSLocationUsageDescription"] == nil) {
      done(@{@"error" : @"macOS asks for location only for an app that says why"});
      return;
    }
    // Off the main thread, which the system warns this can block. The manager
    // answers on the thread it is made on, which needs a run loop.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      if (!CLLocationManager.locationServicesEnabled) {
        done(@{@"status" : @"denied"});
        return;
      }
      dispatch_async(dispatch_get_main_queue(), ^{
        InstrumentLocationQuestion *question = [[InstrumentLocationQuestion alloc] init];
        question.done = done;
        question.asks = asks;
        question.untilAnswered = question;
        question.manager = [[CLLocationManager alloc] init];
        question.manager.delegate = question;
      });
    });
  });
}

/// Where the computer is, once: alive until it is answered, as above.
@interface InstrumentPosition : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, copy) Done done;
@property(nonatomic) BOOL asked;
@property(nonatomic, strong) InstrumentPosition *untilAnswered;
@end

@implementation InstrumentPosition
- (void)answer:(NSDictionary *)result {
  if (self.done == nil) {
    return;
  }
  self.done(result);
  self.done = nil;
  self.untilAnswered = nil;
}

/// Told the standing answer once the manager is made. Never asks the person.
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  if (manager.authorizationStatus != kCLAuthorizationStatusAuthorizedAlways) {
    [self answer:@{@"error" : @"macOS does not let the app use the location"}];
  } else if (!self.asked) {
    self.asked = YES;
    [manager requestLocation];
  }
}

- (void)locationManager:(CLLocationManager *)manager
     didUpdateLocations:(NSArray<CLLocation *> *)locations {
  [self name:locations.lastObject];
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
  [self answer:@{@"error" : error.localizedDescription}];
}

/// Answers with the place `position` is in, which Apple's servers name.
- (void)name:(CLLocation *)position {
  [[[CLGeocoder alloc] init]
      reverseGeocodeLocation:position
             preferredLocale:[NSLocale localeWithLocaleIdentifier:@"en_US"]
           completionHandler:^(NSArray<CLPlacemark *> *places, NSError *error) {
             NSMutableDictionary *found = [NSMutableDictionary dictionaryWithDictionary:@{
               @"accuracyMeters" : @(ceil(MAX(position.horizontalAccuracy, 1))),
               @"latitude" : @(position.coordinate.latitude),
               @"longitude" : @(position.coordinate.longitude),
             }];
             CLPlacemark *place = places.firstObject;
             found[@"city"] = place.locality;
             found[@"country"] = place.ISOcountryCode;
             found[@"region"] = place.administrativeArea;
             found[@"timezone"] = place.timeZone.name;
             [self answer:found];
           }];
}
@end

/// Where the computer is and the place that is in, for an app macOS already
/// lets use the location; an error otherwise. Given a latitude and a
/// longitude, it names the place there and reads no position.
static napi_value currentPosition(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  return answer(env, ^(Done done) {
    // On the main thread, whose run loop the manager answers on.
    dispatch_async(dispatch_get_main_queue(), ^{
      InstrumentPosition *position = [[InstrumentPosition alloc] init];
      position.done = done;
      position.untilAnswered = position;
      if (args.count == 2 && args[0] != NSNull.null && args[1] != NSNull.null) {
        [position name:[[CLLocation alloc] initWithLatitude:[args[0] doubleValue]
                                                  longitude:[args[1] doubleValue]]];
        return;
      }
      position.manager = [[CLLocationManager alloc] init];
      position.manager.desiredAccuracy = kCLLocationAccuracyHundredMeters;
      position.manager.delegate = position;
    });
  });
}

/// What the Finder knows about each entry of a folder beyond what `stat`
/// says: whether it is a package (an app, a Photos library) that the Finder
/// shows as one item, whether its extension is hidden, whether it is hidden,
/// and whether it is an alias. Only entries with something to say are named,
/// and a package carries its kind as the Finder writes it.
///
/// Off the JS thread, which is AppKit's main thread in Electron: a folder of
/// thousands is a few milliseconds, but not ones to take from the window.
static napi_value finderEntries(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *folder = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (folder == nil) {
      done(@{@"error" : @"a folder path is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSArray<NSURLResourceKey> *keys = @[
        NSURLIsPackageKey, NSURLHasHiddenExtensionKey, NSURLIsHiddenKey,
        NSURLIsAliasFileKey, NSURLIsSymbolicLinkKey, NSURLLocalizedTypeDescriptionKey
      ];
      NSError *error = nil;
      NSArray<NSURL *> *urls = [NSFileManager.defaultManager
            contentsOfDirectoryAtURL:[NSURL fileURLWithPath:folder isDirectory:YES]
          includingPropertiesForKeys:keys
                             options:0
                               error:&error];
      if (urls == nil) {
        done(@{@"error" : error.localizedDescription ?: @"could not read the folder"});
        return;
      }
      NSMutableArray *entries = [NSMutableArray array];
      for (NSURL *url in urls) {
        NSDictionary<NSURLResourceKey, id> *values = [url resourceValuesForKeys:keys error:nil];
        BOOL isPackage = [values[NSURLIsPackageKey] boolValue];
        BOOL hidesExtension = [values[NSURLHasHiddenExtensionKey] boolValue];
        BOOL isHidden = [values[NSURLIsHiddenKey] boolValue];
        // A symbolic link answers as an alias too; the browser already
        // follows those itself.
        BOOL isAlias = [values[NSURLIsAliasFileKey] boolValue] &&
                       ![values[NSURLIsSymbolicLinkKey] boolValue];
        if (!isPackage && !hidesExtension && !isHidden && !isAlias) {
          continue;
        }
        NSMutableDictionary *entry = [@{@"name" : url.lastPathComponent} mutableCopy];
        if (isPackage) {
          entry[@"package"] = @YES;
          NSString *kind = values[NSURLLocalizedTypeDescriptionKey];
          if (kind != nil) {
            entry[@"kind"] = kind;
          }
        }
        if (hidesExtension) entry[@"hidesExtension"] = @YES;
        if (isHidden) entry[@"hidden"] = @YES;
        if (isAlias) entry[@"alias"] = @YES;
        [entries addObject:entry];
      }
      done(@{@"entries" : entries});
    });
  });
}

/// The icon the Finder draws for a file, folder or app, as a PNG of the size
/// asked for in pixels, in base64. An app's own icon, not a folder's.
static napi_value fileIcon(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  NSInteger pixels = args.count > 1 && args[1] != NSNull.null ? [args[1] integerValue] : 0;
  return answer(env, ^(Done done) {
    if (path == nil || pixels <= 0) {
      done(@{@"error" : @"a path and a size are required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      if (![NSFileManager.defaultManager fileExistsAtPath:path]) {
        done(@{@"error" : @"nothing is at that path"});
        return;
      }
      NSImage *icon = [NSWorkspace.sharedWorkspace iconForFile:path];
      // Drawn into a bitmap of exactly the pixels asked for: asked for an
      // image alone, the icon hands back whichever stored size is nearest.
      NSBitmapImageRep *bitmap =
          [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
                                                  pixelsWide:pixels
                                                  pixelsHigh:pixels
                                               bitsPerSample:8
                                             samplesPerPixel:4
                                                    hasAlpha:YES
                                                    isPlanar:NO
                                              colorSpaceName:NSDeviceRGBColorSpace
                                                 bytesPerRow:0
                                                bitsPerPixel:0];
      NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
      [NSGraphicsContext saveGraphicsState];
      NSGraphicsContext.currentContext = context;
      context.imageInterpolation = NSImageInterpolationHigh;
      [icon drawInRect:NSMakeRect(0, 0, pixels, pixels)
              fromRect:NSZeroRect
             operation:NSCompositingOperationCopy
              fraction:1];
      [NSGraphicsContext restoreGraphicsState];
      NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
      if (png == nil) {
        done(@{@"error" : @"the icon could not be drawn"});
        return;
      }
      done(@{@"png" : [png base64EncodedStringWithOptions:0]});
    });
  });
}

/// The app the system opens a file or a URL with: a path, or a URL with a
/// scheme, which names the app that handles the scheme (an https URL names
/// the default browser). Its path, display name and bundle id as `app`; none
/// when no app opens it.
static napi_value defaultApp(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *target = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (target == nil) {
      done(@{@"error" : @"a path or a URL is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      BOOL hasScheme = [target rangeOfString:@"^[A-Za-z][A-Za-z0-9+.-]*:"
                                     options:NSRegularExpressionSearch]
                           .location != NSNotFound;
      NSURL *url = hasScheme ? [NSURL URLWithString:target] : [NSURL fileURLWithPath:target];
      NSString *appPath =
          url != nil ? [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:url].path : nil;
      if (appPath.length == 0) {
        done(@{});
        return;
      }
      done(@{
        @"app" : @{
          @"appPath" : appPath,
          @"appName" : [NSFileManager.defaultManager displayNameAtPath:appPath] ?: @"",
          @"bundleId" : [NSBundle bundleWithPath:appPath].bundleIdentifier ?: @"",
        }
      });
    });
  });
}

/// Whether an app's Info.plist marks it a background agent (LSUIElement),
/// which declares document types but has no window to open them in.
static BOOL isBackgroundAgent(NSBundle *bundle) {
  id value = bundle.infoDictionary[@"LSUIElement"];
  if ([value isKindOfClass:NSString.class]) {
    return [value isEqualToString:@"1"] || [value isEqualToString:@"true"];
  }
  return [value isKindOfClass:NSNumber.class] && [value isEqual:@1];
}

/// Every app Launch Services offers to open a file with, in its order, and
/// the one it opens the file with by default: each app's path, display name,
/// bundle id, and whether it is a background agent. An app whose bundle
/// can't be read is left out. What is worth offering is main's to decide.
static napi_value openWithApps(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
      NSURL *file = [NSURL fileURLWithPath:path];
      NSString *defaultPath = [workspace URLForApplicationToOpenURL:file].path ?: @"";
      NSMutableArray *apps = [NSMutableArray array];
      for (NSURL *url in [workspace URLsForApplicationsToOpenURL:file]) {
        NSString *appPath = url.path;
        NSBundle *bundle = appPath.length > 0 ? [NSBundle bundleWithPath:appPath] : nil;
        if (bundle == nil) {
          continue;
        }
        [apps addObject:@{
          @"appPath" : appPath,
          @"appName" : [NSFileManager.defaultManager displayNameAtPath:appPath] ?: @"",
          @"bundleId" : bundle.bundleIdentifier ?: @"",
          @"background" : isBackgroundAgent(bundle) ? @YES : @NO,
        }];
      }
      done(@{@"defaultPath" : defaultPath, @"apps" : apps});
    });
  });
}

/// Where Launch Services finds the app with a bundle id, from its own
/// database alone: no app is opened, read or sent an event, so nothing asks
/// the person for permission. Nothing when no such app is installed.
static napi_value appForBundleId(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *bundleId = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (bundleId == nil) {
      done(@{@"error" : @"a bundle id is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSString *appPath =
          [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:bundleId].path;
      done(appPath.length > 0 ? @{@"appPath" : appPath} : @{});
    });
  });
}

/// When the app with a bundle id was last opened, in epoch milliseconds: now
/// for one that is running, and otherwise the date Spotlight keeps with the
/// app, read without a query and without asking the person for permission.
/// Nothing when the app is not installed or has no date.
static napi_value appLastOpened(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *bundleId = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (bundleId == nil) {
      done(@{@"error" : @"a bundle id is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
      NSDate *openedAt = nil;
      if ([NSRunningApplication runningApplicationsWithBundleIdentifier:bundleId].count > 0) {
        openedAt = NSDate.date;
      } else {
        NSURL *url = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:bundleId];
        NSMetadataItem *item = url != nil ? [[NSMetadataItem alloc] initWithURL:url] : nil;
        openedAt = [item valueForAttribute:NSMetadataItemLastUsedDateKey];
      }
      done(openedAt != nil ? @{@"openedAt" : @(floor(openedAt.timeIntervalSince1970 * 1000))}
                           : @{});
    });
  });
}

/// Gives a folder or file a custom icon from image data (any format NSImage
/// reads, SVG included) in base64, as the Finder's Get Info does. One at a
/// time, on a queue of its own: AppKit's icon writer is not safe to call from
/// two threads at once, and macOS can hold a write while it asks the person
/// for access, which must not hold the window.
static napi_value setFileIcon(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  NSString *base64 = args.count > 1 && args[1] != NSNull.null ? args[1] : nil;
  return answer(env, ^(Done done) {
    if (path == nil || base64 == nil) {
      done(@{@"error" : @"a path and an image are required"});
      return;
    }
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      queue = dispatch_queue_create("work.instrument.set-file-icon", DISPATCH_QUEUE_SERIAL);
    });
    dispatch_async(queue, ^{
      NSData *data = [[NSData alloc] initWithBase64EncodedString:base64 options:0];
      NSImage *image = data != nil ? [[NSImage alloc] initWithData:data] : nil;
      if (image == nil || !image.isValid) {
        done(@{@"error" : @"the image could not be read"});
        return;
      }
      if (![NSWorkspace.sharedWorkspace setIcon:image forFile:path options:0]) {
        done(@{@"error" : @"the icon could not be set"});
        return;
      }
      done(@{@"set" : @YES});
    });
  });
}

/// Whether a file is on this computer by name only, its contents kept by a
/// cloud service (SF_DATALESS in its flags), read without downloading it.
/// Answered at once, not as a Promise: one stat is quicker than a hop off the
/// JS thread and back. False when the file can't be read.
static napi_value isDataless(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  struct stat status;
  BOOL dataless = path != nil && stat(path.fileSystemRepresentation, &status) == 0 &&
                  (status.st_flags & SF_DATALESS) != 0;
  napi_value result;
  napi_get_boolean(env, dataless, &result);
  return result;
}

/// How much of a file iCloud is downloading is here, 0 to 100, as Spotlight
/// says (`NSMetadataUbiquitousItemPercentDownloadedKey`); null where it says
/// nothing, as for a file another cloud service keeps. The percent comes only
/// from a ubiquitous scope, and a query by path finds nothing, so the query
/// asks by name in the file's folder and keeps the result at its path.
///
/// On a queue of the query's own rather than the JS thread, which is AppKit's
/// main thread in Electron: a query runs on the thread it is started from.
static napi_value downloadPercent(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    NSOperationQueue *queue = [[NSOperationQueue alloc] init];
    queue.maxConcurrentOperationCount = 1;
    NSMetadataQuery *query = [[NSMetadataQuery alloc] init];
    query.operationQueue = queue;
    NSURL *url = [NSURL fileURLWithPath:path];
    query.searchScopes = @[
      NSMetadataQueryAccessibleUbiquitousExternalDocumentsScope,
      url.URLByDeletingLastPathComponent
    ];
    query.predicate = [NSPredicate
        predicateWithFormat:@"%K == %@", NSMetadataItemFSNameKey, url.lastPathComponent];
    __block BOOL settled = NO;
    __block id observer = nil;
    void (^finish)(NSDictionary *) = ^(NSDictionary *result) {
      if (settled) return;
      settled = YES;
      [query stopQuery];
      [NSNotificationCenter.defaultCenter removeObserver:observer];
      done(result);
    };
    observer = [NSNotificationCenter.defaultCenter
        addObserverForName:NSMetadataQueryDidFinishGatheringNotification
                    object:query
                     queue:queue
                usingBlock:^(NSNotification *note) {
                  [query disableUpdates];
                  id percent = NSNull.null;
                  for (NSMetadataItem *item in query.results) {
                    if ([[item valueForAttribute:NSMetadataItemPathKey] isEqual:path]) {
                      percent =
                          [item valueForAttribute:NSMetadataUbiquitousItemPercentDownloadedKey]
                              ?: NSNull.null;
                      break;
                    }
                  }
                  finish(@{@"percent" : percent});
                }];
    [queue addOperationWithBlock:^{
      if (![query startQuery]) {
        finish(@{@"error" : @"the query did not start"});
      }
    }];
    // Spotlight answers in tens of milliseconds; one that never finishes
    // gathering says nothing.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC),
                   dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
                     [queue addOperationWithBlock:^{
                       finish(@{@"percent" : NSNull.null});
                     }];
                   });
  });
}

/// Where a Finder alias points, without asking anyone to sign in to a server
/// or mounting a volume to find out; an error for a path that is not an alias
/// or whose target is gone.
static napi_value resolveAlias(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSURL *url = [NSURL fileURLWithPath:path];
      NSNumber *isAlias = nil;
      [url getResourceValue:&isAlias forKey:NSURLIsAliasFileKey error:nil];
      if (!isAlias.boolValue) {
        done(@{@"error" : @"not an alias"});
        return;
      }
      NSError *error = nil;
      NSURL *target = [NSURL URLByResolvingAliasFileAtURL:url
                                                  options:NSURLBookmarkResolutionWithoutUI |
                                                          NSURLBookmarkResolutionWithoutMounting
                                                    error:&error];
      if (target == nil) {
        done(@{@"error" : error.localizedDescription ?: @"the alias leads nowhere"});
        return;
      }
      done(@{@"path" : target.path});
    });
  });
}

/// The files on the general pasteboard, every one of them: the Finder's Copy
/// puts each on an item of its own, where Electron's clipboard reads only the
/// first. Read where it is called, on AppKit's thread, which is quick.
static napi_value pasteboardFiles(napi_env env, napi_callback_info info) {
  return answer(env, ^(Done done) {
    NSArray<NSURL *> *urls = [NSPasteboard.generalPasteboard
        readObjectsForClasses:@[ NSURL.class ]
                      options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
    NSMutableArray<NSString *> *paths = [NSMutableArray array];
    for (NSURL *url in urls ?: @[]) {
      if (url.path != nil) {
        [paths addObject:url.path];
      }
    }
    done(@{@"paths" : paths});
  });
}

/// The files of the drag in the air, every one of them, while it is still
/// held: a page hears only how many there are until they are let go, and the
/// window draws them by name before then. Read on AppKit's thread, as above.
static napi_value dragFiles(napi_env env, napi_callback_info info) {
  return answer(env, ^(Done done) {
    NSArray<NSURL *> *urls = [[NSPasteboard pasteboardWithName:NSPasteboardNameDrag]
        readObjectsForClasses:@[ NSURL.class ]
                      options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
    NSMutableArray<NSString *> *paths = [NSMutableArray array];
    for (NSURL *url in urls ?: @[]) {
      if (url.path != nil) {
        [paths addObject:url.path];
      }
    }
    done(@{@"paths" : paths});
  });
}

/// An errno by the name Node gives it, so main reads a failure as it would
/// one of its own.
static NSString *errnoName(int code) {
  switch (code) {
    case EACCES: return @"EACCES";
    case EEXIST: return @"EEXIST";
    case EINVAL: return @"EINVAL";
    case EISDIR: return @"EISDIR";
    case ENOENT: return @"ENOENT";
    case ENOSPC: return @"ENOSPC";
    case ENOTDIR: return @"ENOTDIR";
    case ENOTEMPTY: return @"ENOTEMPTY";
    case ENOTSUP: return @"ENOTSUP";
    case EPERM: return @"EPERM";
    case EROFS: return @"EROFS";
    case EXDEV: return @"EXDEV";
    default: return [NSString stringWithFormat:@"E%d", code];
  }
}

/// A rename that fails rather than replace what is at the new name:
/// `renamex_np` with RENAME_EXCL, which the file system checks and renames
/// in one step, so nothing can take the name in between.
static napi_value renameExclusive(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  NSString *from = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  NSString *to = args.count > 1 && args[1] != NSNull.null ? args[1] : nil;
  return answer(env, ^(Done done) {
    if (from == nil || to == nil) {
      done(@{@"error" : @"two paths are required", @"code" : @"EINVAL"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      if (renamex_np(from.fileSystemRepresentation, to.fileSystemRepresentation, RENAME_EXCL) ==
          0) {
        done(@{@"renamed" : @YES});
        return;
      }
      int code = errno;
      done(@{@"error" : @(strerror(code)), @"code" : errnoName(code)});
    });
  });
}

/// Takes the locked and hidden flags and the extended attributes off a clone,
/// and dates it now, so it is what a copy of the bytes alone would be.
static BOOL plainClone(const char *path, const struct stat *original) {
  // First, since nothing else can change a locked file.
  if (chflags(path, 0) != 0) {
    return NO;
  }
  // A file's attributes can be removed only where it can be written.
  mode_t mode = original->st_mode & 0777;
  if (chmod(path, mode | S_IWUSR) != 0) {
    return NO;
  }
  ssize_t size = listxattr(path, NULL, 0, 0);
  if (size > 0) {
    NSMutableData *names = [NSMutableData dataWithLength:(NSUInteger)size];
    size = listxattr(path, names.mutableBytes, names.length, 0);
    const char *list = names.bytes;
    for (ssize_t at = 0; at < size; at += (ssize_t)strlen(list + at) + 1) {
      // macOS keeps some to itself (com.apple.provenance), which stay.
      removexattr(path, list + at, 0);
    }
  }
  return chmod(path, mode) == 0 && utimes(path, NULL) == 0;
}

/// Clones a file to a name nothing is at (`clonefile`), sharing its bytes
/// until one of the two changes, so it takes no longer for a large one. In
/// this process, since a file dragged into the app is this process's to read.
/// Refuses what is not a whole plain file here: a folder, one iCloud has not
/// downloaded, and one the disk keeps compressed, whose bytes are in an
/// attribute.
static napi_value cloneFile(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  NSString *from = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  NSString *to = args.count > 1 && args[1] != NSNull.null ? args[1] : nil;
  return answer(env, ^(Done done) {
    if (from == nil || to == nil) {
      done(@{@"error" : @"two paths are required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      const char *source = from.fileSystemRepresentation;
      const char *target = to.fileSystemRepresentation;
      struct stat original;
      if (stat(source, &original) != 0) {
        done(@{@"error" : @(strerror(errno))});
        return;
      }
      if (!S_ISREG(original.st_mode) || (original.st_flags & (SF_DATALESS | UF_COMPRESSED)) != 0) {
        done(@{@"error" : @"not a file that can be cloned"});
        return;
      }
      if (clonefile(source, target, 0) != 0) {
        done(@{@"error" : @(strerror(errno))});
        return;
      }
      if (!plainClone(target, &original)) {
        int code = errno;
        chflags(target, 0);
        unlink(target);
        done(@{@"error" : @(strerror(code))});
        return;
      }
      done(@{@"cloned" : @YES});
    });
  });
}

/// Moves a thing to the Trash and says where it landed, which the app could
/// not find by reading the Trash without Full Disk Access.
static napi_value trashItem(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSURL *landed = nil;
      NSError *error = nil;
      if (![NSFileManager.defaultManager trashItemAtURL:[NSURL fileURLWithPath:path]
                                       resultingItemURL:&landed
                                                  error:&error]) {
        done(@{
          @"error" : error.localizedDescription ?: @"it could not be moved to the Trash",
          @"domain" : error.domain ?: @"",
          @"code" : @(error.code)
        });
        return;
      }
      done(landed.path != nil ? @{@"trashed" : landed.path} : @{@"trashed" : NSNull.null});
    });
  });
}

/// Moves a thing to the Trash through NSWorkspace, which takes a file
/// iCloud Drive keeps (Desktop and Documents while iCloud syncs them) where
/// NSFileManager's trashItemAtURL refuses it for want of permission, and
/// says where it landed, with no prompt.
static napi_value recycleItem(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    NSURL *url = [NSURL fileURLWithPath:path];
    [NSWorkspace.sharedWorkspace
           recycleURLs:@[ url ]
      completionHandler:^(NSDictionary<NSURL *, NSURL *> *newURLs, NSError *error) {
        if (error != nil) {
          done(@{@"error" : error.localizedDescription ?: @"it could not be moved to the Trash"});
          return;
        }
        NSString *landed = newURLs[url].path;
        done(landed != nil ? @{@"trashed" : landed} : @{@"trashed" : NSNull.null});
      }];
  });
}

/// Whether the disk a path is on tells names apart by case, as the disk
/// itself says: APFS and HFS+ answer either way, and most others do too.
static napi_value caseSensitivity(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    errno = 0;
    long sensitive = pathconf(path.fileSystemRepresentation, _PC_CASE_SENSITIVE);
    if (sensitive < 0) {
      done(@{@"error" : errno == 0 ? @"the disk does not say" : @(strerror(errno))});
      return;
    }
    done(@{@"caseSensitive" : sensitive == 1 ? @YES : @NO});
  });
}

/// Where the file with an id (its inode number) is now, on the disk a folder
/// is on: a file keeps its id through a rename or a move on its disk.
static napi_value pathOfFileId(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  NSString *folder = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  NSString *fileId = args.count > 1 && args[1] != NSNull.null ? args[1] : nil;
  return answer(env, ^(Done done) {
    if (folder == nil || fileId == nil) {
      done(@{@"error" : @"a folder and a file id are required"});
      return;
    }
    struct statfs disk;
    char path[PATH_MAX];
    if (statfs(folder.fileSystemRepresentation, &disk) != 0 ||
        fsgetpath(path, sizeof(path), &disk.f_fsid, strtoull(fileId.UTF8String, NULL, 10)) < 0) {
      done(@{@"error" : @(strerror(errno))});
      return;
    }
    NSString *found = [NSString stringWithUTF8String:path];
    done(found != nil ? @{@"path" : found} : @{@"error" : @"the path is not text"});
  });
}

/// Whether iCloud keeps a path in step (NSURLIsUbiquitousItemKey), as the
/// system itself says: Documents is one while iCloud syncs Desktop and
/// Documents. Asks after the path alone, never what is in it.
static napi_value isUbiquitousItem(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *path = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (path == nil) {
      done(@{@"error" : @"a path is required"});
      return;
    }
    // The answer can come from the system's iCloud service, off the JS thread.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSNumber *ubiquitous = nil;
      NSError *error = nil;
      if (![[NSURL fileURLWithPath:path] getResourceValue:&ubiquitous
                                                   forKey:NSURLIsUbiquitousItemKey
                                                    error:&error]) {
        done(@{@"error" : error.localizedDescription ?: @"the system does not say"});
        return;
      }
      done(@{@"ubiquitous" : ubiquitous.boolValue ? @YES : @NO});
    });
  });
}

/// Whether macOS lets the app control another app with Apple Events, asked
/// by its bundle id, without sending one: allowed, denied, not-asked, or
/// not-running, since macOS answers for a running app alone. With "request"
/// as the second argument, a question nobody has answered raises the
/// system's prompt and waits for the answer. Here, not in the helper: the
/// app's own process holds the Apple Events entitlement.
static napi_value automationStatus(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 2);
  NSString *bundleId = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  BOOL request = args.count > 1 && [args[1] isEqual:@"request"];
  return answer(env, ^(Done done) {
    if (bundleId == nil) {
      done(@{@"error" : @"a bundle id is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSData *bytes = [bundleId dataUsingEncoding:NSUTF8StringEncoding];
      AEAddressDesc target;
      if (AECreateDesc(typeApplicationBundleID, bytes.bytes, (Size)bytes.length, &target) !=
          noErr) {
        done(@{@"error" : @"could not name the app"});
        return;
      }
      OSStatus status =
          AEDeterminePermissionToAutomateTarget(&target, typeWildCard, typeWildCard, request);
      AEDisposeDesc(&target);
      switch (status) {
        case noErr:
          done(@{@"status" : @"allowed"});
          break;
        case errAEEventNotPermitted:
          done(@{@"status" : @"denied"});
          break;
        case errAEEventWouldRequireUserConsent:
          done(@{@"status" : @"not-asked"});
          break;
        case procNotFound:
          done(@{@"status" : @"not-running"});
          break;
        default:
          done(@{@"status" : @"unknown"});
      }
    });
  });
}

/// Whether one of macOS's own permission prompts is on screen: a window of
/// UserNotificationCenter, the process that draws the prompts for folders and
/// apps. The window list names a window's owner without the screen recording
/// permission, which only its title needs.
static napi_value promptOnScreen(napi_env env, napi_callback_info info) {
  return answer(env, ^(Done done) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      CFArrayRef windows =
          CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
      BOOL shown = NO;
      for (NSDictionary *window in (__bridge NSArray *)windows) {
        if ([window[(__bridge NSString *)kCGWindowOwnerName]
                isEqualToString:@"UserNotificationCenter"]) {
          shown = YES;
          break;
        }
      }
      if (windows != NULL) {
        CFRelease(windows);
      }
      done(@{@"onScreen" : shown ? @YES : @NO});
    });
  });
}

/// The smallest window taken for one a person works in: a tooltip, a menu or
/// a status item of the app is smaller, or on another layer.
static const CGFloat APP_WINDOW_MIN_WIDTH = 200;
static const CGFloat APP_WINDOW_MIN_HEIGHT = 120;

/// Where an app's windows are on screen, front to back, by its bundle id, and
/// whether it is the app in front: what a card standing beside the window a
/// person is working in goes by. The window list gives a window's owner and
/// frame without the screen recording permission, which only its title and
/// its picture need. Frames are in the screen's points from the top left of
/// the main display, as Electron places its own windows.
static napi_value appWindows(napi_env env, napi_callback_info info) {
  NSArray *args = stringArguments(env, info, 1);
  NSString *bundleId = args.count > 0 && args[0] != NSNull.null ? args[0] : nil;
  return answer(env, ^(Done done) {
    if (bundleId == nil) {
      done(@{@"error" : @"a bundle id is required"});
      return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSMutableSet *pids = [NSMutableSet set];
      BOOL inFront = NO;
      for (NSRunningApplication *app in
           [NSRunningApplication runningApplicationsWithBundleIdentifier:bundleId]) {
        [pids addObject:@(app.processIdentifier)];
        inFront = inFront || app.active;
      }
      NSMutableArray *frames = [NSMutableArray array];
      if (pids.count > 0) {
        CFArrayRef windows = CGWindowListCopyWindowInfo(
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
        for (NSDictionary *window in (__bridge NSArray *)windows) {
          NSNumber *owner = window[(__bridge NSString *)kCGWindowOwnerPID];
          if (owner == nil || ![pids containsObject:owner] ||
              [window[(__bridge NSString *)kCGWindowLayer] intValue] != 0) {
            continue;
          }
          CGRect bounds;
          NSDictionary *frame = window[(__bridge NSString *)kCGWindowBounds];
          if (frame == nil ||
              !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)frame, &bounds) ||
              bounds.size.width < APP_WINDOW_MIN_WIDTH ||
              bounds.size.height < APP_WINDOW_MIN_HEIGHT) {
            continue;
          }
          [frames addObject:@{
            @"x" : @(bounds.origin.x),
            @"y" : @(bounds.origin.y),
            @"width" : @(bounds.size.width),
            @"height" : @(bounds.size.height)
          }];
        }
        if (windows != NULL) {
          CFRelease(windows);
        }
      }
      done(@{
        @"running" : pids.count > 0 ? @YES : @NO,
        @"inFront" : inFront ? @YES : @NO,
        @"windows" : frames
      });
    });
  });
}

/// Lets one of the app's own windows, named by its window number, take a
/// click while another app stays in front. AppKit gives a window that only at
/// its creation, from NSWindowStyleMaskNonactivatingPanel, and Electron's
/// panel type adds that mask afterward, where the window server never hears
/// of it; `_setPreventsActivation:` is the call AppKit's own initializer
/// makes. It is not public, so a macOS without it answers `applied: false`.
///
/// On the JS thread, which is AppKit's main thread in Electron.
static napi_value preventActivation(napi_env env, napi_callback_info info) {
  napi_value argv[1];
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  int32_t number = 0;
  BOOL hasNumber = argc > 0 && napi_get_value_int32(env, argv[0], &number) == napi_ok;
  return answer(env, ^(Done done) {
    NSWindow *window = hasNumber ? [NSApp windowWithWindowNumber:number] : nil;
    SEL setPreventsActivation = NSSelectorFromString(@"_setPreventsActivation:");
    if (window == nil || ![window respondsToSelector:setPreventsActivation]) {
      done(@{@"applied" : @NO});
      return;
    }
    ((void (*)(id, SEL, BOOL))objc_msgSend)(window, setPreventsActivation, YES);
    done(@{@"applied" : @YES});
  });
}

/// Hands a press that has started to move over to the window server, which
/// moves the window, named by its window number, as a drag on its title bar
/// does: tiling, Spaces and the screen's edges included. The press reaches
/// main over IPC, so the event AppKit is handling then is rarely the mouse's;
/// one is made at the pointer in its place.
///
/// On the JS thread, which is AppKit's main thread in Electron.
static napi_value startWindowDrag(napi_env env, napi_callback_info info) {
  napi_value argv[1];
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  int32_t number = 0;
  BOOL hasNumber = argc > 0 && napi_get_value_int32(env, argv[0], &number) == napi_ok;
  return answer(env, ^(Done done) {
    NSWindow *window = hasNumber ? [NSApp windowWithWindowNumber:number] : nil;
    if (window == nil || NSEvent.pressedMouseButtons == 0) {
      done(@{@"started" : @NO});
      return;
    }
    NSEvent *event = NSApp.currentEvent;
    if (event == nil || event.window != window ||
        (event.type != NSEventTypeLeftMouseDown && event.type != NSEventTypeLeftMouseDragged)) {
      event = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                 location:[window convertPointFromScreen:NSEvent.mouseLocation]
                            modifierFlags:0
                                timestamp:NSProcessInfo.processInfo.systemUptime
                             windowNumber:window.windowNumber
                                  context:nil
                              eventNumber:0
                               clickCount:1
                                 pressure:1];
    }
    [window performWindowDragWithEvent:event];
    done(@{@"started" : @YES});
  });
}

/// Whether one of the app's own windows, named by its window number, is on
/// the Space the person is looking at; for a window not on screen, whether
/// showing it would put it there. Answered at once, not as a Promise, as
/// AppKit answers it from what it already has. Undefined for a number that
/// names no window of the app.
///
/// On the JS thread, which is AppKit's main thread in Electron.
static napi_value isOnActiveSpace(napi_env env, napi_callback_info info) {
  napi_value argv[1];
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  int32_t number = 0;
  BOOL hasNumber = argc > 0 && napi_get_value_int32(env, argv[0], &number) == napi_ok;
  NSWindow *window = hasNumber ? [NSApp windowWithWindowNumber:number] : nil;
  napi_value result;
  if (window == nil) {
    napi_get_undefined(env, &result);
  } else {
    napi_get_boolean(env, window.isOnActiveSpace, &result);
  }
  return result;
}

/// Where a click that brings a window forward goes no further (websites,
/// chats, open dialogs): rectangles from the window's top left, in points.
static char kWakeOnlyAreas;
/// Chromium's own answer to `acceptsFirstMouse:`, with Electron's
/// `acceptFirstMouse` read into it.
static BOOL (*acceptsFirstMouse)(id, SEL, NSEvent *);
/// The last click those areas kept, by its event's number.
static NSInteger wakeOnlyEventNumber = -1;

/// AppKit asks this of the view under a click on a window that is not in
/// front, before it sends the click anywhere, and a NO leaves it at bringing
/// the window forward: no press, drag or release follows. The window is already
/// the main one by the time it asks, so `isMainWindow` says nothing here.
static BOOL acceptsFirstMouseOutsideAreas(NSView *self, SEL command, NSEvent *event) {
  NSWindow *window = self.window;
  NSArray<NSValue *> *areas = objc_getAssociatedObject(window, &kWakeOnlyAreas);
  if (event != nil && areas.count > 0) {
    NSPoint point = event.locationInWindow;
    point.y = NSHeight(window.contentView.frame) - point.y;
    for (NSValue *area in areas) {
      if (NSPointInRect(point, area.rectValue)) {
        wakeOnlyEventNumber = event.eventNumber;
        return NO;
      }
    }
  }
  return acceptsFirstMouse(self, command, event);
}

/// Takes those areas for a window, named by its window number, as x, y, width
/// and height one after another. Answers whether clicks can be kept from them: false where Chromium's view goes by another name or the number
/// names no window of the app.
///
/// On the JS thread, which is AppKit's main thread in Electron.
static napi_value setWakeOnlyAreas(napi_env env, napi_callback_info info) {
  napi_value argv[2];
  size_t argc = 2;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  int32_t number = 0;
  uint32_t length = 0;
  BOOL hasArguments = argc == 2 && napi_get_value_int32(env, argv[0], &number) == napi_ok &&
                      napi_get_array_length(env, argv[1], &length) == napi_ok;
  NSWindow *window = hasArguments ? [NSApp windowWithWindowNumber:number] : nil;
  if (acceptsFirstMouse == NULL) {
    Class view = NSClassFromString(@"RenderWidgetHostViewCocoa");
    Method method = class_getInstanceMethod(view, @selector(acceptsFirstMouse:));
    if (method != NULL) {
      acceptsFirstMouse = (BOOL (*)(id, SEL, NSEvent *))method_getImplementation(method);
      // Added to the class itself where it only inherits the method, so no
      // other view's answer changes.
      class_replaceMethod(view, @selector(acceptsFirstMouse:), (IMP)acceptsFirstMouseOutsideAreas,
                          method_getTypeEncoding(method));
    }
  }
  if (window != nil) {
    NSMutableArray<NSValue *> *areas = [NSMutableArray array];
    for (uint32_t i = 0; i + 3 < length; i += 4) {
      double sides[4] = {0};
      for (uint32_t side = 0; side < 4; side++) {
        napi_value value;
        napi_get_element(env, argv[1], i + side, &value);
        napi_get_value_double(env, value, &sides[side]);
      }
      [areas addObject:[NSValue valueWithRect:NSMakeRect(sides[0], sides[1], sides[2], sides[3])]];
    }
    objc_setAssociatedObject(window, &kWakeOnlyAreas, areas, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  napi_value result;
  napi_get_boolean(env, window != nil && acceptsFirstMouse != NULL, &result);
  return result;
}

/// Saves a notice to the person's own CloudKit database, which tells their
/// phone: the record's name, then its fields as JSON.
static napi_value saveNotice(napi_env env, napi_callback_info info) {
  NSArray *arguments = stringArguments(env, info, 2);
  return answer(env, ^(Done done) {
    NSString *name = arguments.count > 1 ? arguments[0] : nil;
    NSString *json = arguments.count > 1 ? arguments[1] : nil;
    NSDictionary *fields =
        [json isKindOfClass:NSString.class]
            ? [NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding]
                                              options:0
                                                error:nil]
            : nil;
    if (![name isKindOfClass:NSString.class] || ![fields isKindOfClass:NSDictionary.class]) {
      done(@{@"error" : @"expected a record name and its fields"});
      return;
    }
    InstrumentSaveNotice(name, fields, done);
  });
}

/// Deletes the notice saved under a name.
static napi_value deleteNotice(napi_env env, napi_callback_info info) {
  NSArray *arguments = stringArguments(env, info, 1);
  return answer(env, ^(Done done) {
    NSString *name = arguments.firstObject;
    if (![name isKindOfClass:NSString.class]) {
      done(@{@"error" : @"expected a record name"});
      return;
    }
    InstrumentDeleteNotice(name, done);
  });
}

/// Hands the function a watch was given one JSON text, on the JS thread.
static void tell(napi_env env, napi_value js_callback, void *context, void *data) {
  char *json = data;
  if (env != NULL) {
    napi_value receiver;
    napi_value text;
    napi_get_undefined(env, &receiver);
    napi_create_string_utf8(env, json, NAPI_AUTO_LENGTH, &text);
    napi_call_function(env, receiver, js_callback, 1, &text, NULL);
  }
  free(json);
}

/// Puts a notification in Notification Center from its id, the id of the
/// chat whose notifications the system stacks together, its title, subtitle
/// and body, as a passive one: macOS lists it with no banner and no sound,
/// which no option of Electron's asks for.
static napi_value postQuietNotification(napi_env env, napi_callback_info info) {
  NSArray *arguments = stringArguments(env, info, 5);
  return answer(env, ^(Done done) {
    if (!inAppBundle() || arguments.count < 5) {
      done(@{@"error" : @"expected the app itself, and a notification's five strings"});
      return;
    }
    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.threadIdentifier = arguments[1];
    content.title = arguments[2];
    content.subtitle = arguments[3];
    content.body = arguments[4];
    content.interruptionLevel = UNNotificationInterruptionLevelPassive;
    [UNUserNotificationCenter.currentNotificationCenter
        addNotificationRequest:[UNNotificationRequest requestWithIdentifier:arguments[0]
                                                                    content:content
                                                                    trigger:nil]
         withCompletionHandler:^(NSError *error) {
           done(error != nil ? @{@"error" : error.localizedDescription} : @{@"posted" : @YES});
         }];
  });
}

/// Removes the monitor as the JS environment goes, when the function it
/// calls goes too.
static void endPressWatch(napi_env env, void *data, void *hint) {
  NSArray *monitors = CFBridgingRelease(data);
  for (id monitor in monitors) {
    [NSEvent removeMonitor:monitor];
  }
}

/// Calls the function it is given with each press of the main button on a
/// window of the app, as JSON text: when, the window's number, where in it from
/// its top left in points, the view under it, and whether it only brought the
/// window forward. The press goes on as it would have. Answers at once whether
/// it watches.
///
/// Leaves out a press that is nowhere on the window, which no hand made: window
/// switchers (AltTab, yabai, AutoRaise) send one, its place NaN or far away, to
/// give a window the keyboard.
static napi_value watchPresses(napi_env env, napi_callback_info info) {
  napi_value argv[1];
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_valuetype type = napi_undefined;
  if (argc > 0) {
    napi_typeof(env, argv[0], &type);
  }
  BOOL watches = type == napi_function;
  if (watches) {
    NSMutableArray *monitors = [NSMutableArray array];
    napi_value name;
    napi_create_string_utf8(env, "instrument-mac-presses", NAPI_AUTO_LENGTH, &name);
    napi_threadsafe_function tsfn;
    napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1,
                                    (void *)CFBridgingRetain(monitors), endPressWatch, NULL, tell,
                                    &tsfn);
    // The watch alone never keeps the process running.
    napi_unref_threadsafe_function(env, tsfn);
    id monitor = [NSEvent
        addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
                                     handler:^NSEvent *(NSEvent *event) {
                                       NSWindow *window = event.window;
                                       NSView *content = window.contentView;
                                       if (content == nil) {
                                         return event;
                                       }
                                       NSPoint point = event.locationInWindow;
                                       NSRect bounds = {NSZeroPoint, window.frame.size};
                                       if (!isfinite(point.x) || !isfinite(point.y) ||
                                           !NSPointInRect(point, NSInsetRect(bounds, -1, -1))) {
                                         return event;
                                       }
                                       NSView *view = [content.superview ?: content hitTest:point];
                                       NSInteger number = event.eventNumber;
                                       NSMutableDictionary *press = [@{
                                         @"at" : @(floor(NSDate.date.timeIntervalSince1970 * 1000)),
                                         @"windowNumber" : @(window.windowNumber),
                                         @"x" : @(point.x),
                                         @"y" : @(NSHeight(content.frame) - point.y),
                                         @"view" : view != nil ? NSStringFromClass(view.class)
                                                               : @"none",
                                         @"isFront" : window.isKeyWindow ? @YES : @NO,
                                       } mutableCopy];
                                       // Told once AppKit has handled the press, which is when
                                       // it asks `acceptsFirstMouse:`.
                                       dispatch_async(dispatch_get_main_queue(), ^{
                                         press[@"isWakeOnly"] =
                                             number == wakeOnlyEventNumber ? @YES : @NO;
                                         char *text = jsonText(press);
                                         if (text != NULL) {
                                           napi_call_threadsafe_function(tsfn, text,
                                                                         napi_tsfn_nonblocking);
                                         }
                                       });
                                       return event;
                                     }];
    [monitors addObject:monitor];
  }
  napi_value result;
  napi_get_boolean(env, watches, &result);
  return result;
}

static void endSwipeWatch(napi_env env, void *data, void *hint) { hearSwipes(nil); }

/// Calls the function it is given with each step of a two-finger swipe over a
/// window `followSwipes` was told of, as JSON text (`SwipeHeard` in swipe.h).
static napi_value watchSwipes(napi_env env, napi_callback_info info) {
  napi_value argv[1];
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_valuetype type = napi_undefined;
  if (argc > 0) {
    napi_typeof(env, argv[0], &type);
  }
  if (type == napi_function) {
    napi_value name;
    napi_create_string_utf8(env, "instrument-mac-swipes", NAPI_AUTO_LENGTH, &name);
    napi_threadsafe_function tsfn;
    napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, endSwipeWatch, NULL, tell,
                                    &tsfn);
    // The watch alone never keeps the process running.
    napi_unref_threadsafe_function(env, tsfn);
    hearSwipes(^(NSDictionary *swipe) {
      char *text = jsonText(swipe);
      if (text != NULL) {
        napi_call_threadsafe_function(tsfn, text, napi_tsfn_nonblocking);
      }
    });
  }
  napi_value result;
  napi_get_undefined(env, &result);
  return result;
}

static NSWindow *windowArgument(napi_env env, napi_callback_info info) {
  napi_value argv[1];
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  int32_t number = 0;
  return argc == 1 && napi_get_value_int32(env, argv[0], &number) == napi_ok
             ? [NSApp windowWithWindowNumber:number]
             : nil;
}

/// Watches for swipes on the window with this number, and answers whether it
/// could: false where Chromium's page view goes by another name, has no place
/// for a recognizer, or is not there yet.
static napi_value followSwipesOf(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_get_boolean(env, followSwipes(windowArgument(env, info)), &result);
  return result;
}

static napi_value refuseSwipeOf(napi_env env, napi_callback_info info) {
  refuseSwipe(windowArgument(env, info));
  napi_value result;
  napi_get_undefined(env, &result);
  return result;
}

static const struct {
  const char *name;
  napi_callback fn;
} FUNCTIONS[] = {
    {"automationStatus", automationStatus},
    {"promptOnScreen", promptOnScreen},
    {"appWindows", appWindows},
    {"preventActivation", preventActivation},
    {"startWindowDrag", startWindowDrag},
    {"fileIcon", fileIcon},
    {"defaultApp", defaultApp},
    {"openWithApps", openWithApps},
    {"appForBundleId", appForBundleId},
    {"appLastOpened", appLastOpened},
    {"setFileIcon", setFileIcon},
    {"isDataless", isDataless},
    {"downloadPercent", downloadPercent},
    {"isOnActiveSpace", isOnActiveSpace},
    {"setWakeOnlyAreas", setWakeOnlyAreas},
    {"finderEntries", finderEntries},
    {"pasteboardFiles", pasteboardFiles},
    {"dragFiles", dragFiles},
    {"renameExclusive", renameExclusive},
    {"cloneFile", cloneFile},
    {"caseSensitivity", caseSensitivity},
    {"pathOfFileId", pathOfFileId},
    {"isUbiquitousItem", isUbiquitousItem},
    {"trashItem", trashItem},
    {"recycleItem", recycleItem},
    {"resolveAlias", resolveAlias},
    {"notificationStatus", notificationStatus},
    {"requestNotifications", requestNotifications},
    {"locationAccess", locationAccess},
    {"currentPosition", currentPosition},
    {"postQuietNotification", postQuietNotification},
    {"bundleIdentifier", bundleIdentifier},
    {"saveNotice", saveNotice},
    {"deleteNotice", deleteNotice},
    {"watchPresses", watchPresses},
    {"watchSwipes", watchSwipes},
    {"followSwipes", followSwipesOf},
    {"refuseSwipe", refuseSwipeOf},
};

NAPI_MODULE_INIT() {
  for (size_t i = 0; i < sizeof(FUNCTIONS) / sizeof(FUNCTIONS[0]); i++) {
    napi_value fn;
    napi_create_function(env, FUNCTIONS[i].name, NAPI_AUTO_LENGTH, FUNCTIONS[i].fn, NULL, &fn);
    napi_set_named_property(env, exports, FUNCTIONS[i].name, fn);
  }
  return exports;
}
