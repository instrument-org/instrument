// Test only (mac-swipes.test.ts), never packaged: a window in plain node whose
// view stands in for Chromium's, with the same place for a recognizer, and
// gestures sent to the recognizer as that view sends them.

#import <AppKit/AppKit.h>
#include <node_api.h>
#include <objc/message.h>
#include <objc/runtime.h>

@interface RenderWidgetHostViewCocoa : NSView
@property(nonatomic, strong) id recognizer;
@end
@implementation RenderWidgetHostViewCocoa
- (void)setResponderDelegate:(id)recognizer {
  self.recognizer = recognizer;
}
@end

@interface Finger : NSObject
@property(nonatomic) NSPoint normalizedPosition;
@end
@implementation Finger
@end

/// What the recognizer reads of an event.
@interface Gesture : NSObject
@property(nonatomic) NSEventType type;
@property(nonatomic) NSEventPhase phase;
@property(nonatomic) NSEventPhase momentumPhase;
@property(nonatomic) CGFloat scrollingDeltaX;
@property(nonatomic) CGFloat scrollingDeltaY;
@property(nonatomic) NSPoint at;
@end
@implementation Gesture
- (BOOL)isDirectionInvertedFromDevice {
  return YES;
}
- (NSPoint)locationInWindow {
  return NSMakePoint(50, 60);
}
- (NSSet *)touchesMatchingPhase:(NSTouchPhase)phase inView:(NSView *)view {
  Finger *finger = [[Finger alloc] init];
  finger.normalizedPosition = self.at;
  return [NSSet setWithObject:finger];
}
@end

static NSWindow *window;
static RenderWidgetHostViewCocoa *view;

static BOOL swipesAreOn(id self, SEL command) { return YES; }

/// Makes the window and answers its number.
static napi_value openWindow(napi_env env, napi_callback_info info) {
  [NSApplication sharedApplication];
  // The Mac's own Swipe Between Pages setting, on whatever this runs on.
  method_setImplementation(
      class_getClassMethod(NSEvent.class, @selector(isSwipeTrackingFromScrollEventsEnabled)),
      (IMP)swipesAreOn);
  window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 100)
                                       styleMask:NSWindowStyleMaskBorderless
                                         backing:NSBackingStoreBuffered
                                           defer:NO];
  view = [[RenderWidgetHostViewCocoa alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
  [window.contentView addSubview:view];
  napi_value number;
  napi_create_int32(env, (int32_t)window.windowNumber, &number);
  return number;
}

/// Sends one step by its name, and answers whether it was kept from the page.
static napi_value sendStep(napi_env env, napi_callback_info info) {
  napi_value argv[4];
  size_t argc = 4;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  char name[32];
  size_t length;
  napi_get_value_string_utf8(env, argv[0], name, sizeof name, &length);
  double x = 0;
  double y = 0;
  double phase = 0;
  if (argc > 2) {
    napi_get_value_double(env, argv[1], &x);
    napi_get_value_double(env, argv[2], &y);
  }
  if (argc > 3) {
    napi_get_value_double(env, argv[3], &phase);
  }
  Gesture *gesture = [[Gesture alloc] init];
  gesture.at = NSMakePoint(x, y);
  NSString *step = @(name);
  BOOL isKept = NO;
  id recognizer = view.recognizer;
  if ([step isEqual:@"down"]) {
    [recognizer touchesBeganWithEvent:(NSEvent *)gesture];
  } else if ([step isEqual:@"move"]) {
    [recognizer touchesMovedWithEvent:(NSEvent *)gesture];
  } else if ([step isEqual:@"up"]) {
    [recognizer touchesEndedWithEvent:(NSEvent *)gesture];
  } else if ([step isEqual:@"used"] || [step isEqual:@"unused"]) {
    ((void (*)(id, SEL, const void *, BOOL))objc_msgSend)(
        recognizer, NSSelectorFromString(@"rendererHandledGestureScrollEvent:consumed:"), NULL,
        [step isEqual:@"used"]);
    if ([step isEqual:@"unused"]) {
      ((void (*)(id, SEL, const void *))objc_msgSend)(
          recognizer, NSSelectorFromString(@"rendererHandledOverscrollEvent:"), NULL);
    }
  } else {
    gesture.type = NSEventTypeScrollWheel;
    gesture.scrollingDeltaX = x;
    gesture.scrollingDeltaY = y;
    if ([step isEqual:@"coast"]) {
      gesture.momentumPhase = (NSEventPhase)phase;
    } else {
      gesture.phase = (NSEventPhase)phase;
    }
    isKept = ((BOOL (*)(id, SEL, id))objc_msgSend)(
        recognizer, NSSelectorFromString(@"handleEvent:"), gesture);
  }
  napi_value result;
  napi_get_boolean(env, isKept, &result);
  return result;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "open", NAPI_AUTO_LENGTH, openWindow, NULL, &fn);
  napi_set_named_property(env, exports, "open", fn);
  napi_create_function(env, "send", NAPI_AUTO_LENGTH, sendStep, NULL, &fn);
  napi_set_named_property(env, exports, "send", fn);
  return exports;
}
