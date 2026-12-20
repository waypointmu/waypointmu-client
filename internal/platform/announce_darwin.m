#import <Cocoa/Cocoa.h>
#include "announce_darwin.h"

// The call is the one Apple documents for AppKit:
//   NSAccessibilityPostNotificationWithUserInfo(element, NSAccessibilityAnnouncementRequestedNotification,
//     @{NSAccessibilityAnnouncementKey: text, NSAccessibilityPriorityKey: @(priority)})
// Apple's sample posts on the application's main window (NSApp.mainWindow). VoiceOver decides from the priority whether to
// speak at once or after the speech in progress; with VoiceOver off the call does nothing. Posted on the main thread.
int wpmuAnnounce(const char *text, int priority) {
    if (text == NULL || text[0] == 0) return 0;
    NSString *s = [NSString stringWithUTF8String:text];
    if (s == nil || s.length == 0) return 0;
    NSAccessibilityPriorityLevel level = NSAccessibilityPriorityMedium;
    if (priority >= 2) level = NSAccessibilityPriorityHigh;
    else if (priority <= 0) level = NSAccessibilityPriorityLow;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (NSApp == nil) return;
        id element = [NSApp mainWindow];
        if (element == nil) element = [NSApp keyWindow];
        if (element == nil) element = NSApp;
        NSAccessibilityPostNotificationWithUserInfo(element, NSAccessibilityAnnouncementRequestedNotification,
            @{NSAccessibilityAnnouncementKey : s, NSAccessibilityPriorityKey : @(level)});
    });
    return 1;
}
