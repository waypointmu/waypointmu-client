#import <Cocoa/Cocoa.h>
#include "screenreader_darwin.h"

// NSWorkspace.isVoiceOverEnabled (macOS 10.13 and later)
int wpmuVoiceOverEnabled(void) {
    if (![[NSWorkspace sharedWorkspace] respondsToSelector:@selector(isVoiceOverEnabled)]) return 0;
    return [[NSWorkspace sharedWorkspace] isVoiceOverEnabled] ? 1 : 0;
}
