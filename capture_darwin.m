#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <stdlib.h>
#include <string.h>
#include "capture_darwin.h"

static WKWebView *wpmuFindWebView(NSView *v) {
    if ([v isKindOfClass:[WKWebView class]]) return (WKWebView *)v;
    for (NSView *s in v.subviews) {
        WKWebView *w = wpmuFindWebView(s);
        if (w != nil) return w;
    }
    return nil;
}

static char *wpmuDupError(NSString *s) { return strdup([s UTF8String]); }

int wpmuCaptureWindow(void **png, char **err) {
    *png = NULL;
    *err = NULL;
    if ([NSThread isMainThread]) {
        *err = wpmuDupError(@"capture called on the main thread");
        return -1;
    }
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block NSData *data = nil;
    __block NSString *why = nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *w = [NSApp mainWindow];
        if (w == nil) w = [NSApp keyWindow];
        if (w == nil && [[NSApp windows] count] > 0) w = [[NSApp windows] objectAtIndex:0];
        WKWebView *wv = w != nil ? wpmuFindWebView(w.contentView) : nil;
        if (wv == nil) {
            why = @"the window has no web view";
            dispatch_semaphore_signal(done);
            return;
        }
        WKSnapshotConfiguration *cfg = [[WKSnapshotConfiguration alloc] init];
        cfg.rect = wv.bounds;
        cfg.afterScreenUpdates = YES;
        [wv takeSnapshotWithConfiguration:cfg completionHandler:^(NSImage *img, NSError *e) {
            if (img == nil) {
                why = e != nil ? [e localizedDescription] : @"the web view returned no image";
            } else {
                CGImageRef cg = [img CGImageForProposedRect:NULL context:nil hints:nil];
                if (cg == NULL) {
                    why = @"the snapshot has no bitmap";
                } else {
                    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:cg];
                    data = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                    if (data == nil) why = @"the snapshot could not be encoded as PNG";
                }
            }
            dispatch_semaphore_signal(done);
        }];
    });
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC)) != 0) {
        *err = wpmuDupError(@"the window did not answer within 10 seconds");
        return -1;
    }
    if (data == nil) {
        *err = wpmuDupError(why != nil ? why : @"unknown error");
        return -1;
    }
    void *buf = malloc([data length]);
    if (buf == NULL) {
        *err = wpmuDupError(@"out of memory");
        return -1;
    }
    memcpy(buf, [data bytes], [data length]);
    *png = buf;
    return (int)[data length];
}
