// Test only (mac-presses.test.ts), never packaged: a window in plain node, and
// presses of the main button sent to it through AppKit, as macOS sends the
// app's own.

#import <AppKit/AppKit.h>
#include <node_api.h>

static NSWindow *window;

/// Sends the window a press at x and y from its bottom left, in points, and
/// runs what is waiting on the main queue after it.
static napi_value press(napi_env env, napi_callback_info info) {
  napi_value argv[2];
  size_t argc = 2;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  double x = 0;
  double y = 0;
  napi_get_value_double(env, argv[0], &x);
  napi_get_value_double(env, argv[1], &y);
  if (window == nil) {
    [NSApplication sharedApplication];
    window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 100)
                                         styleMask:NSWindowStyleMaskBorderless
                                           backing:NSBackingStoreBuffered
                                             defer:NO];
  }
  NSEvent *event = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                      location:NSMakePoint(x, y)
                                 modifierFlags:0
                                     timestamp:0
                                  windowNumber:window.windowNumber
                                       context:nil
                                   eventNumber:1
                                    clickCount:1
                                      pressure:1];
  // Taken from the queue as the app's run loop does, which is where a monitor
  // hears it.
  [NSApp postEvent:event atStart:YES];
  NSEvent *next = [NSApp nextEventMatchingMask:NSEventMaskLeftMouseDown
                                     untilDate:[NSDate dateWithTimeIntervalSinceNow:1]
                                        inMode:NSDefaultRunLoopMode
                                       dequeue:YES];
  if (next != nil) {
    [NSApp sendEvent:next];
  }
  CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.01, false);
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "press", NAPI_AUTO_LENGTH, press, NULL, &fn);
  napi_set_named_property(env, exports, "press", fn);
  return exports;
}
