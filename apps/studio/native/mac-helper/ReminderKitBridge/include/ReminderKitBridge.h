#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// What Reminders keeps about a reminder and EventKit does not show: the
/// Urgent switch, the flag, tags, the link, images, the early reminder, its
/// parent and its section. Read and written through ReminderKit, the private
/// framework EventKit's reminders come from, which is looked up at run time.
/// A macOS without a part of it answers without that part, and a call it
/// turns down comes back as an error, never an exception.
///
/// Reminders and lists are named by EventKit's `calendarItemIdentifier` and
/// `calendarIdentifier`, which are ReminderKit's ids too.
@interface ReminderKitBridge : NSObject

/// Nil on a macOS with no ReminderKit.
+ (nullable instancetype)open;

/// The features the list's account takes, of `urgent`, `flagged`, `tags`,
/// `url`, `images`, `early`, `parent`, `section` and `hourly`.
- (nullable NSSet<NSString *> *)featuresOfList:(NSString *)listId
                                         error:(NSError **)error;

/// The names of the list's sections, in the order it shows them.
- (nullable NSArray<NSString *> *)sectionsOfList:(NSString *)listId
                                           error:(NSError **)error;

/// By reminder id, only what each has: `urgent` and `flagged` (true),
/// `tags`, `urls` and `imageFiles` (strings), `early` (`{unit, count}`,
/// units 0 to 4 for minutes to months), `parent` (its id), `section` and
/// `hourly` (the hours between repeats, which EventKit reports as days).
- (nullable NSDictionary<NSString *, NSDictionary<NSString *, id> *> *)
    detailsOfReminders:(NSArray<NSString *> *)ids
                 error:(NSError **)error;

/// Saves every change given in one save, or none of them:
///
/// - `urgent`, `flagged`: a boolean.
/// - `tags`: the names the reminder ends up with.
/// - `url`: the link, or an empty string for none.
/// - `removeImages`: true to take out the images there are.
/// - `images`: `{path, width, height}` for each image to add.
/// - `early`: `{unit, count}`, or an empty dictionary for none.
/// - `parent`: the id of the reminder it goes under, or an empty string to
///   take it out from under one.
/// - `section`: its name, made when the list has none by it, or an empty
///   string for no section.
/// - `hourly`: the hours between repeats.
///
/// ReminderKit also saves the Urgent switch, with no error, on a reminder
/// with no time due, where nothing rings. The caller turns that down.
- (BOOL)changeReminder:(NSString *)reminderId
                    to:(NSDictionary<NSString *, id> *)changes
                 error:(NSError **)error;

@end

NS_ASSUME_NONNULL_END
