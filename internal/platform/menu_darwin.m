#import <Cocoa/Cocoa.h>
#import "menu_darwin.h"

extern void goEditAction(int action);

@interface WpmuEditTarget : NSObject
- (void)wpmuUndo:(id)sender;
- (void)wpmuRedo:(id)sender;
- (void)wpmuSettings:(id)sender;
- (void)wpmuAbout:(id)sender;
- (void)wpmuCheckUpdates:(id)sender;
@end

@implementation WpmuEditTarget
- (void)wpmuUndo:(id)sender { goEditAction(0); }
- (void)wpmuRedo:(id)sender { goEditAction(1); }
- (void)wpmuSettings:(id)sender { goEditAction(2); }
- (void)wpmuAbout:(id)sender { goEditAction(3); }
- (void)wpmuCheckUpdates:(id)sender { goEditAction(4); }
@end

static WpmuEditTarget *wpmuTarget = nil;

void wpmuFixEditMenu(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (wpmuTarget == nil) wpmuTarget = [WpmuEditTarget new];
        // "Settings..." (Cmd-,) belongs in the application menu on macOS, after About
        NSArray<NSMenuItem *> *tops = [[NSApp mainMenu] itemArray];
        NSMenu *appMenu = tops.count > 0 ? [tops[0] submenu] : nil;
        // Wails only builds an About item when it is given a native About panel, which we do not use (the
        // page has its own About dialog), so the application menu gets its own: About, then Settings...
        if (appMenu != nil && [appMenu indexOfItemWithTarget:wpmuTarget andAction:@selector(wpmuSettings:)] < 0) {
            NSMenuItem *about = [[NSMenuItem alloc] initWithTitle:@"About WaypointMU" action:@selector(wpmuAbout:) keyEquivalent:@""];
            [about setTarget:wpmuTarget];
            NSMenuItem *st = [[NSMenuItem alloc] initWithTitle:@"Settings\u2026" action:@selector(wpmuSettings:) keyEquivalent:@","];
            [st setKeyEquivalentModifierMask:NSEventModifierFlagCommand];
            [st setTarget:wpmuTarget];
            // "Check for Updates..." sits under About, as in other Mac apps; it opens Settings at Updates
            NSMenuItem *upd = [[NSMenuItem alloc] initWithTitle:@"Check for Updates\u2026" action:@selector(wpmuCheckUpdates:) keyEquivalent:@""];
            [upd setTarget:wpmuTarget];
            [appMenu insertItem:about atIndex:0];
            [appMenu insertItem:upd atIndex:1];
            [appMenu insertItem:[NSMenuItem separatorItem] atIndex:2];
            [appMenu insertItem:st atIndex:3];
            [appMenu insertItem:[NSMenuItem separatorItem] atIndex:4];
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
                    [it setTarget:wpmuTarget];
                    [it setAction:undo ? @selector(wpmuUndo:) : @selector(wpmuRedo:)];
                }
            }
        }
    });
}

void wpmuSetMenuTooltips(const char *spec) {
    NSString *all = [NSString stringWithUTF8String:spec];
    dispatch_async(dispatch_get_main_queue(), ^{
        NSString *sep = [NSString stringWithFormat:@"%C", (unichar)0x1f];
        for (NSString *line in [all componentsSeparatedByString:@"\n"]) {
            NSArray<NSString *> *parts = [line componentsSeparatedByString:sep];
            if (parts.count < 2) continue;
            NSMenu *menu = [NSApp mainMenu];
            NSMenuItem *item = nil;
            for (NSUInteger i = 0; i + 1 < parts.count && menu != nil; i++) {
                item = [menu itemWithTitle:parts[i]];
                if (item == nil) break;
                menu = (i + 2 < parts.count) ? [item submenu] : nil;
            }
            if (item != nil) [item setToolTip:parts[parts.count - 1]];
        }
    });
}

// wpmuRequestAttention bounces the Dock icon (informational: once) or cancels it. Only while the app is not active.
static NSInteger wpmuAttention = 0;
void wpmuRequestAttention(int on) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (on) {
            if (![NSApp isActive]) wpmuAttention = [NSApp requestUserAttention:NSInformationalRequest];
        } else if (wpmuAttention != 0) {
            [NSApp cancelUserAttentionRequest:wpmuAttention];
            wpmuAttention = 0;
        }
    });
}
