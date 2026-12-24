#import "ReminderKitBridge.h"

#import <dlfcn.h>

// ReminderKit's own methods, as this file calls them. Its classes are looked
// up by name, so nothing here links the framework.
@interface NSObject (ReminderKit)
+ (id)objectIDWithURL:(NSURL *)url;
+ (id)fetchOptionsIncludingDueDateDeltaAlerts;
- (id)initWithStore:(id)store;
- (id)fetchListWithObjectID:(id)objectID error:(NSError **)error;
- (NSArray *)fetchListSectionsWithListObjectID:(id)objectID error:(NSError **)error;
- (id)fetchListSectionWithReminderID:(id)objectID error:(NSError **)error;
- (id)fetchReminderWithObjectID:(id)objectID
                   fetchOptions:(id)options
                          error:(NSError **)error;
- (NSDictionary *)fetchRemindersWithObjectIDs:(NSArray *)objectIDs
                                 fetchOptions:(id)options
                                        error:(NSError **)error;
- (id)updateReminder:(id)reminder;
- (id)updateList:(id)list;
- (BOOL)saveSynchronouslyWithError:(NSError **)error;
- (void)setIsUrgentStateEnabledForCurrentUser:(BOOL)urgent;
- (void)setFlagged:(NSInteger)flagged;
- (void)removeAllHashtags;
- (id)addHashtagWithType:(NSInteger)type name:(NSString *)name;
- (void)removeURLAttachments;
- (id)addURLAttachmentWithURL:(NSURL *)url;
- (void)removeAttachment:(id)attachment;
- (id)addImageAttachmentWithURL:(NSURL *)url
                          width:(NSUInteger)width
                         height:(NSUInteger)height
                          error:(NSError **)error;
- (void)removeAllFetchedDueDateDeltaAlerts;
- (id)initWithUnit:(NSInteger)unit count:(NSInteger)count;
- (id)addDueDateDeltaAlertWithDueDateDelta:(id)delta;
- (void)addReminderChangeItem:(id)changeItem;
- (void)removeFromParentReminder;
- (BOOL)hasSubtasksWithError:(NSError **)error;
- (id)addListSectionWithDisplayName:(NSString *)name
      toListSectionContextChangeItem:(id)context;
- (id)initWithMemberIdentifier:(NSUUID *)member
               groupIdentifier:(NSUUID *)group
                    isObsolete:(BOOL)obsolete
                    modifiedOn:(NSDate *)date;
- (id)initWithMemberships:(NSArray *)memberships;
- (void)setUnsavedMembershipsOfRemindersInSections:(id)memberships;
- (void)removeAllRecurrenceRules;
- (id)addRecurrenceRuleWithFrequency:(NSInteger)frequency
                            interval:(NSInteger)interval
                                 end:(id)end;
@end

static NSString *const kFramework =
    @"/System/Library/PrivateFrameworks/ReminderKit.framework/ReminderKit";

/// REMHashtag's type for a tag a person typed.
static const NSInteger kTypedHashtag = 1;
/// REMRecurrenceRule's frequency past EventKit's daily to yearly, 0 to 3.
static const NSInteger kHourly = 4;

static NSError *failure(NSString *message) {
  return [NSError errorWithDomain:@"ReminderKitBridge"
                             code:1
                         userInfo:@{NSLocalizedDescriptionKey : message}];
}

/// The property, or nil on a macOS whose class has none by the name.
static id value(id object, NSString *key) {
  return [object respondsToSelector:NSSelectorFromString(key)]
             ? [object valueForKey:key]
             : nil;
}

static id objectID(NSString *kind, NSString *uuid) {
  NSString *url =
      [NSString stringWithFormat:@"x-apple-reminderkit://%@/%@", kind, uuid];
  return [NSClassFromString(@"REMObjectID")
      objectIDWithURL:[NSURL URLWithString:url]];
}

static NSString *idText(id object) {
  return [(NSUUID *)value(object, @"uuid") UUIDString];
}

/// Runs `body`, turning an exception ReminderKit raises into an error.
static id attempt(NSError **error, id (^body)(NSError **error)) {
  NSError *inner = nil;
  id result = nil;
  @try {
    result = body(&inner);
  } @catch (NSException *exception) {
    result = nil;
    inner = failure(exception.reason ?: exception.name);
  }
  if (result == nil && error != NULL) {
    *error = inner ?: failure(@"Reminders gave no reason");
  }
  return result;
}

@implementation ReminderKitBridge {
  id _store;
}

+ (instancetype)open {
  if (dlopen(kFramework.fileSystemRepresentation, RTLD_NOW) == NULL) {
    return nil;
  }
  id store = attempt(NULL, ^id(NSError **error) {
    return [[NSClassFromString(@"REMStore") alloc] init];
  });
  if (store == nil) {
    return nil;
  }
  ReminderKitBridge *bridge = [[self alloc] init];
  bridge->_store = store;
  return bridge;
}

- (id)list:(NSString *)listId error:(NSError **)error {
  return [_store fetchListWithObjectID:objectID(@"REMCDList", listId)
                                 error:error];
}

- (NSSet<NSString *> *)featuresOfList:(NSString *)listId
                                error:(NSError **)error {
  return attempt(error, ^id(NSError **inner) {
    id list = [self list:listId error:inner];
    if (list == nil) {
      return nil;
    }
    id capabilities = value(value(list, @"account"), @"capabilities");
    NSDictionary<NSString *, NSString *> *names = @{
      @"early" : @"supportsDueDateDeltaAlerts",
      @"flagged" : @"supportsFlagged",
      @"hourly" : @"supportsHourlyRecurrence",
      @"images" : @"supportsAttachments",
      @"parent" : @"supportsSubtasks",
      @"section" : @"supportsSections",
      @"tags" : @"supportsHashtags",
      @"urgent" : @"supportsUrgentAlarm",
      @"url" : @"supportsAttachments",
    };
    NSMutableSet *features = [NSMutableSet set];
    for (NSString *feature in names) {
      if ([value(capabilities, names[feature]) boolValue]) {
        [features addObject:feature];
      }
    }
    return features;
  });
}

- (NSArray<NSString *> *)sectionsOfList:(NSString *)listId
                                  error:(NSError **)error {
  return attempt(error, ^id(NSError **inner) {
    NSArray *sections = [self->_store
        fetchListSectionsWithListObjectID:objectID(@"REMCDList", listId)
                                    error:inner];
    if (sections == nil) {
      return nil;
    }
    NSMutableArray *names = [NSMutableArray array];
    for (id section in sections) {
      [names addObject:value(section, @"displayName") ?: @""];
    }
    return names;
  });
}

- (NSDictionary *)detailsOfReminders:(NSArray<NSString *> *)ids
                               error:(NSError **)error {
  return attempt(error, ^id(NSError **inner) {
    NSMutableArray *objectIDs = [NSMutableArray array];
    for (NSString *reminderId in ids) {
      [objectIDs addObject:objectID(@"REMCDReminder", reminderId)];
    }
    NSDictionary *reminders = [self->_store
        fetchRemindersWithObjectIDs:objectIDs
                       fetchOptions:[self fetchOptions]
                              error:inner];
    if (reminders == nil) {
      return nil;
    }
    Class sectionsView = NSClassFromString(@"REMListSectionsDataView");
    id sections = [[sectionsView alloc] initWithStore:self->_store];
    NSMutableDictionary *details = [NSMutableDictionary dictionary];
    for (id reminder in reminders.allValues) {
      details[idText(value(reminder, @"remObjectID"))] =
          [self detailsOf:reminder sections:sections];
    }
    return details;
  });
}

- (id)fetchOptions {
  Class options = NSClassFromString(@"REMReminderFetchOptions");
  return [options respondsToSelector:@selector
                  (fetchOptionsIncludingDueDateDeltaAlerts)]
             ? [options fetchOptionsIncludingDueDateDeltaAlerts]
             : nil;
}

- (NSDictionary *)detailsOf:(id)reminder sections:(id)sections {
  NSMutableDictionary *details = [NSMutableDictionary dictionary];
  if ([value(value(reminder, @"urgentAlarmContext"),
             @"isUrgentStateEnabledForCurrentUser") boolValue]) {
    details[@"urgent"] = @YES;
  }
  if ([value(value(reminder, @"flaggedContext"), @"flagged") integerValue] >
      0) {
    details[@"flagged"] = @YES;
  }
  NSMutableArray *tags = [NSMutableArray array];
  for (id tag in value(value(reminder, @"hashtagContext"), @"hashtags")) {
    [tags addObject:value(tag, @"name") ?: @""];
  }
  if (tags.count > 0) {
    details[@"tags"] =
        [tags sortedArrayUsingSelector:@selector(localizedStandardCompare:)];
  }
  id attachments = value(reminder, @"attachmentContext");
  NSMutableArray *urls = [NSMutableArray array];
  for (id attachment in value(attachments, @"urlAttachments")) {
    NSURL *url = value(attachment, @"url");
    if (url != nil) {
      [urls addObject:url.absoluteString];
    }
  }
  if (urls.count > 0) {
    details[@"urls"] = urls;
  }
  NSMutableArray *files = [NSMutableArray array];
  for (id attachment in value(attachments, @"imageAttachments")) {
    // Empty for an image iCloud has not brought to this Mac.
    [files addObject:[value(attachment, @"fileURL") path] ?: @""];
  }
  if (files.count > 0) {
    details[@"imageFiles"] = files;
  }
  id early = value(
      [value(value(reminder, @"dueDateDeltaAlertContext"),
             @"dueDateDeltaAlerts") firstObject],
      @"dueDateDelta");
  if (early != nil) {
    details[@"early"] = @{
      @"count" : value(early, @"count") ?: @0,
      @"unit" : value(early, @"unit") ?: @0,
    };
  }
  id rule = [value(reminder, @"recurrenceRules") firstObject];
  if ([value(rule, @"frequency") integerValue] == kHourly) {
    details[@"hourly"] = value(rule, @"interval") ?: @1;
  }
  NSString *parent = idText(value(reminder, @"parentReminderID"));
  if (parent != nil) {
    details[@"parent"] = parent;
  }
  id sectionContext = value(value(reminder, @"list"), @"sectionContext");
  if (parent == nil &&
      [value(sectionContext, @"hasSections") boolValue]) {
    id section =
        [sections fetchListSectionWithReminderID:value(reminder, @"remObjectID")
                                           error:NULL];
    NSString *name = value(section, @"displayName");
    if (name != nil) {
      details[@"section"] = name;
    }
  }
  return details;
}

- (BOOL)changeReminder:(NSString *)reminderId
                    to:(NSDictionary<NSString *, id> *)changes
                 error:(NSError **)error {
  return attempt(error, ^id(NSError **inner) {
           id options = [self fetchOptions];
           id reminder = [self->_store
               fetchReminderWithObjectID:objectID(@"REMCDReminder", reminderId)
                            fetchOptions:options
                                   error:inner];
           if (reminder == nil) {
             return nil;
           }
           id save = [[NSClassFromString(@"REMSaveRequest") alloc]
               initWithStore:self->_store];
           id change = [save updateReminder:reminder];
           if (changes[@"urgent"] != nil) {
             [value(change, @"urgentAlarmContext")
                 setIsUrgentStateEnabledForCurrentUser:[changes[@"urgent"]
                                                           boolValue]];
           }
           if (changes[@"flagged"] != nil) {
             [value(change, @"flaggedContext")
                 setFlagged:[changes[@"flagged"] boolValue] ? 1 : 0];
           }
           if (changes[@"tags"] != nil) {
             id tags = value(change, @"hashtagContext");
             [tags removeAllHashtags];
             for (NSString *name in changes[@"tags"]) {
               [tags addHashtagWithType:kTypedHashtag name:name];
             }
           }
           id attachments = value(change, @"attachmentContext");
           NSString *url = changes[@"url"];
           if (url != nil) {
             [attachments removeURLAttachments];
             if (url.length > 0) {
               [attachments addURLAttachmentWithURL:[NSURL URLWithString:url]];
             }
           }
           if ([changes[@"removeImages"] boolValue]) {
             for (id image in [value(attachments, @"imageAttachments") copy]) {
               [attachments removeAttachment:image];
             }
           }
           for (NSDictionary *image in changes[@"images"]) {
             id added = [attachments
                 addImageAttachmentWithURL:[NSURL
                                               fileURLWithPath:image[@"path"]]
                                     width:[image[@"width"]
                                               unsignedIntegerValue]
                                    height:[image[@"height"]
                                               unsignedIntegerValue]
                                     error:inner];
             if (added == nil) {
               return nil;
             }
           }
           NSDictionary *early = changes[@"early"];
           if (early != nil) {
             id alerts = value(change, @"dueDateDeltaAlertContext");
             [alerts removeAllFetchedDueDateDeltaAlerts];
             if (early.count > 0) {
               Class interval = NSClassFromString(@"REMDueDateDeltaInterval");
               [alerts addDueDateDeltaAlertWithDueDateDelta:
                           [[interval alloc]
                               initWithUnit:[early[@"unit"] integerValue]
                                      count:[early[@"count"] integerValue]]];
             }
           }
           if (changes[@"hourly"] != nil) {
             [change removeAllRecurrenceRules];
             [change addRecurrenceRuleWithFrequency:kHourly
                                           interval:[changes[@"hourly"]
                                                        integerValue]
                                                end:nil];
           }
           NSString *parent = changes[@"parent"];
           if (parent.length > 0) {
             id parentReminder = [self->_store
                 fetchReminderWithObjectID:objectID(@"REMCDReminder", parent)
                              fetchOptions:options
                                     error:inner];
             if (parentReminder == nil) {
               return nil;
             }
             // Reminders goes one level down, and saves a deeper one to no effect.
             if (value(parentReminder, @"parentReminderID") != nil) {
               *inner = failure(@"The parent is a subtask itself, and a subtask has none of its own.");
               return nil;
             }
             if ([value(reminder, @"subtaskContext") hasSubtasksWithError:NULL]) {
               *inner = failure(@"A reminder with subtasks can't become a subtask.");
               return nil;
             }
             [value([save updateReminder:parentReminder], @"subtaskContext")
                 addReminderChangeItem:change];
           } else if (parent != nil && value(reminder, @"parentReminderID")) {
             [change removeFromParentReminder];
             [[save updateList:value(reminder, @"list")]
                 addReminderChangeItem:change];
           }
           if (changes[@"section"] != nil &&
               ![self put:reminder
                   inSection:changes[@"section"]
                        save:save
                       error:inner]) {
             return nil;
           }
           return [save saveSynchronouslyWithError:inner] ? @YES : nil;
         }) != nil;
}

/// Adds the move into the section to `save`. Out of every section is a
/// membership with no group, which is what Reminders writes for it.
- (BOOL)put:(id)reminder
    inSection:(NSString *)name
         save:(id)save
        error:(NSError **)error {
  id list = value(reminder, @"list");
  id context = value([save updateList:list], @"sectionsContextChangeItem");
  id section = nil;
  if (name.length > 0) {
    NSArray *sections = [_store
        fetchListSectionsWithListObjectID:value(list, @"remObjectID")
                                    error:error];
    if (sections == nil) {
      return NO;
    }
    for (id each in sections) {
      if ([value(each, @"displayName") localizedCaseInsensitiveCompare:name] ==
          NSOrderedSame) {
        section = each;
      }
    }
    if (section == nil) {
      section = [save addListSectionWithDisplayName:name
                     toListSectionContextChangeItem:context];
    }
  }
  id membership = [[NSClassFromString(@"REMMembership") alloc]
      initWithMemberIdentifier:value(value(reminder, @"remObjectID"), @"uuid")
               groupIdentifier:value(value(section, @"remObjectID"), @"uuid")
                    isObsolete:NO
                    modifiedOn:[NSDate date]];
  [context setUnsavedMembershipsOfRemindersInSections:
               [[NSClassFromString(@"REMMemberships") alloc]
                   initWithMemberships:@[ membership ]]];
  return YES;
}

@end
