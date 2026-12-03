#import <Cocoa/Cocoa.h>
#import "menu_darwin.h"

extern void goEditAction(int action);

@interface SquatEditTarget : NSObject
- (void)squatUndo:(id)sender;
- (void)squatRedo:(id)sender;
- (void)squatSettings:(id)sender;
- (void)squatAbout:(id)sender;
@end

@implementation SquatEditTarget
- (void)squatUndo:(id)sender { goEditAction(0); }
- (void)squatRedo:(id)sender { goEditAction(1); }
- (void)squatSettings:(id)sender { goEditAction(2); }
- (void)squatAbout:(id)sender { goEditAction(3); }
@end

static SquatEditTarget *squatTarget = nil;

void squatFixEditMenu(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (squatTarget == nil) squatTarget = [SquatEditTarget new];
        // "Settings..." (Cmd-,) belongs in the application menu on macOS, after About
        NSArray<NSMenuItem *> *tops = [[NSApp mainMenu] itemArray];
        NSMenu *appMenu = tops.count > 0 ? [tops[0] submenu] : nil;
        // Wails only builds an About item when it is given a native About panel, which we do not use (the
        // page has its own About dialog), so the application menu gets its own: About, then Settings...
        if (appMenu != nil && [appMenu indexOfItemWithTarget:squatTarget andAction:@selector(squatSettings:)] < 0) {
            NSMenuItem *about = [[NSMenuItem alloc] initWithTitle:@"About WaypointMU" action:@selector(squatAbout:) keyEquivalent:@""];
            [about setTarget:squatTarget];
            NSMenuItem *st = [[NSMenuItem alloc] initWithTitle:@"Settings\u2026" action:@selector(squatSettings:) keyEquivalent:@","];
            [st setKeyEquivalentModifierMask:NSEventModifierFlagCommand];
            [st setTarget:squatTarget];
            [appMenu insertItem:about atIndex:0];
            [appMenu insertItem:[NSMenuItem separatorItem] atIndex:1];
            [appMenu insertItem:st atIndex:2];
            [appMenu insertItem:[NSMenuItem separatorItem] atIndex:3];
        }
        for (NSMenuItem *top in tops) {
            NSMenu *sub = [top submenu];
            if (sub == nil || ![[sub title] isEqualToString:@"Edit"]) continue;
            for (NSMenuItem *it in [sub itemArray]) {
                SEL a = [it action];
                if (a == @selector(undo:) || a == @selector(redo:)) {
                    BOOL undo = (a == @selector(undo:));
                    [it setKeyEquivalent:@""];
                    [it setKeyEquivalentModifierMask:0];
                    [it setTarget:squatTarget];
                    [it setAction:undo ? @selector(squatUndo:) : @selector(squatRedo:)];
                }
            }
        }
    });
}

// squatRequestAttention bounces the Dock icon (informational: once) or cancels it. Only while the app is not active.
static NSInteger squatAttention = 0;
void squatRequestAttention(int on) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (on) {
            if (![NSApp isActive]) squatAttention = [NSApp requestUserAttention:NSInformationalRequest];
        } else if (squatAttention != 0) {
            [NSApp cancelUserAttentionRequest:squatAttention];
            squatAttention = 0;
        }
    });
}
