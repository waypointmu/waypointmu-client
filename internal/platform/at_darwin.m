#import <Cocoa/Cocoa.h>
#include "at_darwin.h"

// A boolean preference from a domain, 0 when absent.
static int wpmuPrefBool(CFStringRef key, CFStringRef domain) {
    CFPropertyListRef v = CFPreferencesCopyAppValue(key, domain);
    if (!v) return 0;
    int on = 0;
    if (CFGetTypeID(v) == CFBooleanGetTypeID()) on = CFBooleanGetValue(v) ? 1 : 0;
    else if (CFGetTypeID(v) == CFNumberGetTypeID()) { int n = 0; CFNumberGetValue(v, kCFNumberIntType, &n); on = n != 0; }
    CFRelease(v);
    return on;
}

void wpmuATState(int *voiceOver, int *reduceMotion, int *highContrast, int *voiceControl, int *switchControl) {
    NSWorkspace *ws = [NSWorkspace sharedWorkspace];
    *voiceOver = [ws respondsToSelector:@selector(isVoiceOverEnabled)] && [ws isVoiceOverEnabled] ? 1 : 0;
    *reduceMotion = [ws respondsToSelector:@selector(accessibilityDisplayShouldReduceMotion)] && [ws accessibilityDisplayShouldReduceMotion] ? 1 : 0;
    *highContrast = [ws respondsToSelector:@selector(accessibilityDisplayShouldIncreaseContrast)] && [ws accessibilityDisplayShouldIncreaseContrast] ? 1 : 0;
    // Voice Control: com.apple.Accessibility CommandAndControlEnabled. Not in Apple's documentation; the key
    // exists in a real com.apple.Accessibility domain, its meaning is inferred from its name.
    *voiceControl = wpmuPrefBool(CFSTR("CommandAndControlEnabled"), CFSTR("com.apple.Accessibility"));
    // Switch Control: com.apple.universalaccess switchOnOffKey. Same caveat (name only), so reported as a guess.
    *switchControl = wpmuPrefBool(CFSTR("switchOnOffKey"), CFSTR("com.apple.universalaccess"));
}
