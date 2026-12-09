// SPDX-License-Identifier: GPL-3.0-or-later

// WKWebView gives its script message handlers to every frame of a page, whatever the frame's origin
// or sandbox, and Wails (v2.10.2, WailsContext.m) carries out whatever arrives on "external": a
// sandboxed iframe could call every bound method of the app by posting there. So the handler is
// wrapped here to drop everything that is not from the main frame, and navigation of a frame to
// anything but its own about: document is refused, so a framed page cannot load an address
// (which would carry data out, or load the client's own page into the frame).
//
// If WailsContext no longer looks as expected the guard is not installed, and package screens stay
// off (screenIsolation).

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#include "frameguard_darwin.h"

static int installed = 0;

typedef void (*ReceiveIMP)(id, SEL, WKUserContentController *, WKScriptMessage *);
static ReceiveIMP originalReceive = NULL;

static void guardedReceive(id self, SEL cmd, WKUserContentController *controller, WKScriptMessage *message) {
    if (message.frameInfo == nil || !message.frameInfo.mainFrame) {
        return;
    }
    originalReceive(self, cmd, controller, message);
}

static void guardedPolicy(id self, SEL cmd, WKWebView *webView, WKNavigationAction *action,
                          void (^decide)(WKNavigationActionPolicy)) {
    WKFrameInfo *target = action.targetFrame;
    if (target != nil && !target.mainFrame && ![action.request.URL.scheme isEqualToString:@"about"]) {
        decide(WKNavigationActionPolicyCancel);
        return;
    }
    decide(WKNavigationActionPolicyAllow);
}

// Run before main, so the navigation method exists when Wails makes itself the web view's delegate
// (WebKit asks which methods a delegate has when it is set).
__attribute__((constructor)) static void installFrameGuard(void) {
    Class wails = objc_getClass("WailsContext");
    if (wails == Nil) {
        return;
    }
    Method receive = class_getInstanceMethod(wails, @selector(userContentController:didReceiveScriptMessage:));
    SEL policy = @selector(webView:decidePolicyForNavigationAction:decisionHandler:);
    if (receive == NULL || class_getInstanceMethod(wails, policy) != NULL) {
        return;
    }
    originalReceive = (ReceiveIMP)method_getImplementation(receive);
    method_setImplementation(receive, (IMP)guardedReceive);
    if (!class_addMethod(wails, policy, (IMP)guardedPolicy, "v@:@@@?")) {
        return;
    }
    installed = 1;
}

int wpmuFrameGuardInstalled(void) { return installed; }
