#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#import "winlist_darwin.h"

extern void goWindowCycle(int dir);
extern void goWindowChoose(int index);

// The symbolic hot key "Move focus to next window" (Cmd-`, System Settings > Keyboard > Keyboard
// Shortcuts) reaches AppKit as a hot key event, not as a key press, so no menu key equivalent or
// key handler sees it: AppKit sends the key window _cycleWindows: (Shift: _cycleWindowsBackwards:)
// and goes round this process's own windows. These are replaced: a WaypointMU process has one
// window and the list is the app's (winlist.go). With the system shortcut switched off, Cmd-` is a
// key press and the Window menu's Next Window item (key equivalent Cmd-`) takes it.
static void wpmuCycle(id self, SEL _cmd, id sender) { goWindowCycle(1); }
static void wpmuCycleBack(id self, SEL _cmd, id sender) { goWindowCycle(-1); }

int wpmuInstallWindowCycle(void) {
    static int done = -1;
    if (done >= 0) return done;
    Class c = [NSWindow class];
    Method f = class_getInstanceMethod(c, NSSelectorFromString(@"_cycleWindows:"));
    Method b = class_getInstanceMethod(c, NSSelectorFromString(@"_cycleWindowsBackwards:"));
    if (f == NULL || b == NULL) {
        done = 0;
        return done;
    }
    method_setImplementation(f, (IMP)wpmuCycle);
    method_setImplementation(b, (IMP)wpmuCycleBack);
    done = 1;
    return done;
}

@interface WpmuWindowTarget : NSObject
- (void)wpmuChoose:(NSMenuItem *)sender;
@end

@implementation WpmuWindowTarget
- (void)wpmuChoose:(NSMenuItem *)sender { goWindowChoose((int)[[sender representedObject] integerValue]); }
@end

static WpmuWindowTarget *wpmuWinTarget = nil;
static const NSInteger wpmuWinTag = 0x77706d75; // "wpmu": the items this file added

void wpmuSetWindowList(const char *spec) {
    NSString *all = [NSString stringWithUTF8String:spec];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (wpmuWinTarget == nil) wpmuWinTarget = [WpmuWindowTarget new];
        NSMenu *win = nil;
        for (NSMenuItem *top in [[NSApp mainMenu] itemArray]) {
            if ([top submenu] != nil && [[[top submenu] title] isEqualToString:@"Window"]) win = [top submenu];
        }
        if (win == nil) return;
        for (NSMenuItem *it in [[win itemArray] copy]) {
            if ([it tag] == wpmuWinTag) [win removeItem:it];
        }
        NSString *sep = [NSString stringWithFormat:@"%C", (unichar)0x1f];
        NSArray<NSString *> *lines = [all componentsSeparatedByString:@"\n"];
        NSInteger idx = 0;
        BOOL listStarted = NO;
        NSMenuItem *s = [NSMenuItem separatorItem];
        [s setTag:wpmuWinTag];
        [win addItem:s];
        for (NSString *line in lines) {
            NSArray<NSString *> *p = [line componentsSeparatedByString:sep];
            if (p.count < 3) continue;
            NSString *action = p[0];
            // an extension's menu section (the layouts): a separator, a heading, and entries that choose by place in the list
            if ([action isEqualToString:@"sep"]) {
                NSMenuItem *sp = [NSMenuItem separatorItem];
                [sp setTag:wpmuWinTag];
                [win addItem:sp];
                idx++;
                continue;
            }
            if ([action isEqualToString:@"head"]) {
                NSMenuItem *hd = [[NSMenuItem alloc] initWithTitle:p[1] action:NULL keyEquivalent:@""];
                [hd setEnabled:NO];
                [hd setTag:wpmuWinTag];
                [win addItem:hd];
                idx++;
                continue;
            }
            if ([action isEqualToString:@"raise"] && !listStarted) {
                listStarted = YES;
                NSMenuItem *s2 = [NSMenuItem separatorItem];
                [s2 setTag:wpmuWinTag];
                [win addItem:s2];
            }
            NSString *key = @"";
            if ([action isEqualToString:@"next"]) key = @"`";
            // Shift-` is "~" on a US keyboard: AppKit matches a shifted key equivalent by the character
            // the key makes with Shift (an item "`" with Shift in its mask never matches)
            if ([action isEqualToString:@"prev"]) key = @"~";
            NSMenuItem *it = [[NSMenuItem alloc] initWithTitle:p[1] action:@selector(wpmuChoose:) keyEquivalent:key];
            if ([key length] > 0) [it setKeyEquivalentModifierMask:NSEventModifierFlagCommand];
            [it setTarget:wpmuWinTarget];
            [it setTag:wpmuWinTag];
            [it setRepresentedObject:@(idx)];
            [it setState:[p[2] isEqualToString:@"1"] ? NSControlStateValueOn : NSControlStateValueOff];
            [win addItem:it];
            idx++;
        }
    });
}

void wpmuActivatePID(int pid) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:(pid_t)pid];
        if (app == nil) return;
        if (@available(macOS 14.0, *)) {
            [NSApp yieldActivationToApplication:app];
            [app activateWithOptions:NSApplicationActivateAllWindows];
        } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
            [app activateWithOptions:(NSApplicationActivateAllWindows | NSApplicationActivateIgnoringOtherApps)];
#pragma clang diagnostic pop
        }
    });
}
