// Chrome's recognizer for a two-finger swipe through history
// (chrome_render_widget_host_view_mac_history_swiper.mm), with its distances,
// in the place Chromium's page view keeps for one: its responder delegate,
// which Electron leaves empty. The view offers it each scroll before the page,
// and says after whether what is under the pointer used the scroll.
//
// A swipe begins only once a scroll went unused, so a table, a map or a code
// block that can still go that way scrolls. A page in the app is drawn by the
// window's one view, and Chromium passes up to it only what the page left.
//
// The view's methods hand over C++ objects, read here only as "there was one",
// so nothing depends on how Chromium lays them out.

#import "swipe.h"
#include <objc/message.h>
#include <objc/runtime.h>

/// How far the fingers go for the swipe to go through, in widths of the trackpad.
static const CGFloat GOES_THROUGH = 0.08;
/// How far before the page stops hearing the scroll.
static const CGFloat TAKES_SCROLL = 0.01;
/// The up and down travel past which it was never a swipe, in heights of the trackpad.
static const CGFloat MOST_VERTICAL = 0.24;
/// The up and down travel under which a swipe is not yet judged by it.
static const CGFloat LEAST_VERTICAL = 0.01;
/// How far a device that says nothing of its fingers (a Magic Mouse) scrolls
/// for the swipe to go through, in points.
static const CGFloat GOES_THROUGH_POINTS = 200;

typedef NS_ENUM(NSInteger, SwipeState) {
  /// Waiting to hear that nothing used the scroll. The page has it.
  SwipePending,
  /// It may be a swipe. The page has the scroll still where it is not flat.
  SwipePotential,
  /// It is one, and the page hears none of it.
  SwipeTracking,
  /// It ended. The page hears nothing of the coasting after it.
  SwipeCompleted,
  /// It was not one, and the page has the scroll.
  SwipeCanceled,
};

static SwipeHeard told;
static NSInteger lastId;
static char kRecognizer;

@interface SwipeRecognizer : NSObject
@property(nonatomic, weak) NSView *view;
- (void)cancel;
@end

@implementation SwipeRecognizer {
  SwipeState _state;
  NSInteger _id;
  BOOL _isShown;
  BOOL _isBack;
  BOOL _isInverted;
  BOOL _hasFingers;
  BOOL _wasUsed;
  BOOL _wentUnused;
  NSPoint _start;
  NSPoint _now;
  CGFloat _vertical;
  NSSize _scrolled;
  NSPoint _pointer;
}

- (void)tell:(NSString *)state progress:(CGFloat)progress {
  NSWindow *window = self.view.window;
  if (told == nil || window == nil) {
    return;
  }
  told(@{
    @"direction" : _isBack ? @"back" : @"forward",
    @"id" : @(_id),
    @"progress" : @(progress),
    @"state" : state,
    @"windowNumber" : @(window.windowNumber),
    @"x" : @(_pointer.x),
    @"y" : @(NSHeight(window.contentView.frame) - _pointer.y),
  });
}

- (CGFloat)progress {
  CGFloat progress;
  if (_hasFingers) {
    progress = (_now.x - _start.x) / GOES_THROUGH;
    if (_isBack != _isInverted) {
      progress = -progress;
    }
  } else {
    progress = (_isBack ? _scrolled.width : -_scrolled.width) / GOES_THROUGH_POINTS;
  }
  return MIN(MAX(progress, 0), 1);
}

- (void)beginBack:(BOOL)isBack event:(NSEvent *)event state:(SwipeState)state {
  _isBack = isBack;
  _isInverted = event.directionInvertedFromDevice;
  _pointer = event.locationInWindow;
  _state = state;
  _id = ++lastId;
  _isShown = YES;
  [self tell:@"pulling" progress:[self progress]];
}

- (void)cancel {
  if (_isShown) {
    _isShown = NO;
    [self tell:@"canceled" progress:0];
  }
  _state = SwipeCanceled;
}

- (void)letGo {
  if (_isShown) {
    _isShown = NO;
    [self tell:@"released" progress:[self progress]];
  }
  _state = SwipeCompleted;
}

// The fingers.

static NSPoint middleOf(NSEvent *event) {
  NSPoint middle = NSZeroPoint;
  NSSet<NSTouch *> *touches = [event touchesMatchingPhase:NSTouchPhaseAny inView:nil];
  for (NSTouch *touch in touches) {
    middle.x += touch.normalizedPosition.x / touches.count;
    middle.y += touch.normalizedPosition.y / touches.count;
  }
  return middle;
}

- (void)touchesBeganWithEvent:(NSEvent *)event {
  _hasFingers = YES;
  _start = _now = middleOf(event);
  _vertical = 0;
  _wasUsed = NO;
  _wentUnused = NO;
}

/// Takes where the fingers are, and answers whether a swipe is still under way.
- (BOOL)followFingers:(NSEvent *)event {
  if (_state == SwipeCanceled || _state == SwipeCompleted) {
    return NO;
  }
  NSPoint now = middleOf(event);
  _vertical += fabs(now.y - _now.y);
  _now = now;
  CGFloat across = fabs(_now.x - _start.x);
  if (_vertical > 2 * across || (_vertical * 1.3 > across && _vertical > LEAST_VERTICAL) ||
      _vertical > MOST_VERTICAL) {
    [self cancel];
    return NO;
  }
  if (_state == SwipePending) {
    return NO;
  }
  if (across > TAKES_SCROLL) {
    _state = SwipeTracking;
  }
  return YES;
}

- (void)touchesMovedWithEvent:(NSEvent *)event {
  if ([self followFingers:event]) {
    [self tell:@"pulling" progress:[self progress]];
  }
}

- (void)touchesCancelledWithEvent:(NSEvent *)event {
  if ([self followFingers:event]) {
    [self cancel];
  }
  _hasFingers = NO;
}

- (void)touchesEndedWithEvent:(NSEvent *)event {
  if ([self followFingers:event]) {
    [self letGo];
  }
  _hasFingers = NO;
}

// What the page did with the scroll.

- (void)rendererHandledGestureScrollEvent:(const void *)event consumed:(BOOL)consumed {
  if (consumed) {
    _wasUsed = YES;
  }
}

- (void)rendererHandledOverscrollEvent:(const void *)params {
  _wentUnused = YES;
}

// The scroll, before the page. YES keeps it from the page.

- (BOOL)handleEvent:(NSEvent *)event {
  return event.type == NSEventTypeScrollWheel && [self takesScroll:event];
}

- (BOOL)takesScroll:(NSEvent *)event {
  if (event.phase == NSEventPhaseBegan) {
    // One whose end never came.
    [self cancel];
    _state = SwipePending;
    _scrolled = NSZeroSize;
    if (!_hasFingers) {
      _wasUsed = NO;
      _wentUnused = NO;
    }
  }
  if (!_hasFingers && _state == SwipeTracking && _isShown) {
    NSEventPhase phase = event.phase != NSEventPhaseNone ? event.phase : event.momentumPhase;
    if (phase == NSEventPhaseEnded) {
      [self letGo];
    } else if (phase == NSEventPhaseCancelled) {
      [self cancel];
    }
  }
  // Chromium hears every scroll begin and end, a swipe's too: after one whose
  // end it missed, it stops saying what a page inside the window did with the
  // next. A plain wheel's scrolls have no phase, and are never a swipe.
  if (event.phase != NSEventPhaseChanged && event.momentumPhase != NSEventPhaseChanged) {
    return NO;
  }
  switch (_state) {
    case SwipeCanceled:
      return NO;
    case SwipeCompleted:
      return YES;
    case SwipePotential:
      return event.scrollingDeltaY == 0;
    case SwipeTracking:
      return _hasFingers || [self followScroll:event];
    case SwipePending:
      break;
  }
  if (event.momentumPhase != NSEventPhaseNone || _wasUsed || !_wentUnused ||
      !NSEvent.swipeTrackingFromScrollEventsEnabled) {
    return NO;
  }
  if (!_hasFingers) {
    _scrolled.width += event.scrollingDeltaX;
    _scrolled.height += event.scrollingDeltaY;
    if (fabs(_scrolled.width) <= fabs(_scrolled.height)) {
      return NO;
    }
    [self beginBack:event.scrollingDeltaX >= 0 event:event state:SwipeTracking];
    return YES;
  }
  CGFloat across = _now.x - _start.x;
  if (fabs(across) < 0.001) {
    return NO;
  }
  [self beginBack:(across > 0) == event.directionInvertedFromDevice
            event:event
            state:SwipePotential];
  return event.scrollingDeltaY == 0;
}

- (BOOL)followScroll:(NSEvent *)event {
  _scrolled.width += event.scrollingDeltaX;
  _scrolled.height += event.scrollingDeltaY;
  if (fabs(_scrolled.height) > fabs(_scrolled.width) * 1.5 && fabs(_scrolled.height) > 30) {
    [self cancel];
    return NO;
  }
  [self tell:@"pulling" progress:[self progress]];
  return YES;
}

- (void)viewGone:(NSView *)view {
  [self cancel];
}

@end

void hearSwipes(SwipeHeard heard) { told = heard; }

static void eachPageView(NSView *view, void (^visit)(NSView *)) {
  if ([view isKindOfClass:NSClassFromString(@"RenderWidgetHostViewCocoa")]) {
    visit(view);
    return;
  }
  for (NSView *child in view.subviews) {
    eachPageView(child, visit);
  }
}

BOOL followSwipes(NSWindow *window) {
  SEL slot = NSSelectorFromString(@"setResponderDelegate:");
  __block BOOL follows = NO;
  if (NSClassFromString(@"RenderWidgetHostViewCocoa") == nil) {
    return NO;
  }
  eachPageView(window.contentView, ^(NSView *view) {
    if (![view respondsToSelector:slot]) {
      return;
    }
    follows = YES;
    if (objc_getAssociatedObject(view, &kRecognizer) != nil) {
      return;
    }
    SwipeRecognizer *recognizer = [[SwipeRecognizer alloc] init];
    recognizer.view = view;
    objc_setAssociatedObject(view, &kRecognizer, recognizer, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    ((void (*)(id, SEL, id))objc_msgSend)(view, slot, recognizer);
  });
  return follows;
}

void refuseSwipe(NSWindow *window) {
  eachPageView(window.contentView, ^(NSView *view) {
    [(SwipeRecognizer *)objc_getAssociatedObject(view, &kRecognizer) cancel];
  });
}
