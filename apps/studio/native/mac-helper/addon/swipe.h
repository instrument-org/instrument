// Back and forward by two fingers on the trackpad, told apart from scrolling
// the way Chrome does.

#import <AppKit/AppKit.h>

/// What is told of a swipe as it goes: the window's number, which swipe it is
/// (`id`), its direction, how far it is toward going through (`progress`, 0 to
/// 1), `state` ("pulling", "released" or "canceled"), and where the pointer is
/// from the window's top left, in points.
typedef void (^SwipeHeard)(NSDictionary *swipe);

/// Has every swipe told to `heard`, or to nothing when it is nil.
void hearSwipes(SwipeHeard heard);

/// Watches for swipes on what the window shows, once per page view. NO where
/// Chromium's page view is not found or has no place for a recognizer.
BOOL followSwipes(NSWindow *window);

/// Ends the swipe under way in the window: what it is over has nowhere to go
/// that way, or keeps swipes for itself. Its scrolling goes to the page again.
void refuseSwipe(NSWindow *window);
