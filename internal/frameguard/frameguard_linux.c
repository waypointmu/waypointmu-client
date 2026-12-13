//go:build linux && desktop

// SPDX-License-Identifier: GPL-3.0-or-later

// WebKitGTK gives a script message handler to every frame of a page and does not say which frame
// spoke (macOS says: frameguard_darwin.m). Wails (v2.10.2, desktop/linux/window.go) registers its
// "external" handler like that, and carries out whatever arrives on it: a sandboxed frame could call
// every bound method of the app, or quit it, by posting there.
//
// So the handler is moved out of reach, into an isolated script world of its own (a world's
// scripts and handlers are invisible to the page's world, in every frame). What the page may use
// is only a stand-in, put in the top frame alone: window.webkit.messageHandlers.external, whose
// postMessage raises a DOM event on the top document under a name chosen at random for this run;
// a relay script in the isolated world, also in the top frame alone, passes it to the real
// handler. A frame inside the page has no stand-in, and cannot raise an event on a document that
// is not its own (a sandboxed frame has no origin). Wails' own runtime is none the wiser.
//
// The web view is taken in hand when it is put in its container, which Wails does before it asks
// for the page (so the first document already has the scripts). If any step fails the web view is
// left as it is and package screens stay off (screenIsolation).

#include <gtk/gtk.h>
#include <webkit2/webkit2.h>
#include <string.h>
#include "frameguard_linux.h"

static gint state = 0;

#define WORLD "wpmu-bridge"

static const char *RELAY_HEAD =
    "(function(){"
    "var h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.external;"
    "if(!h)return;"
    "document.addEventListener('";
static const char *RELAY_TAIL =
    "',function(e){h.postMessage(String(e.detail))},true);"
    "})();";

static const char *SHIM_HEAD =
    "(function(){"
    "var ev='";
static const char *SHIM_TAIL =
    "';"
    "var ext=Object.freeze({postMessage:function(m){document.dispatchEvent(new CustomEvent(ev,{detail:String(m)}))}});"
    "var mh=window.webkit&&window.webkit.messageHandlers;"
    "if(mh){try{Object.defineProperty(mh,'external',{value:ext});return}catch(e){}}"
    "Object.defineProperty(window,'webkit',{value:Object.freeze({messageHandlers:Object.freeze({external:ext})})});"
    "})();";

static gboolean guardWebView(WebKitWebView *view) {
    WebKitUserContentManager *ucm = webkit_web_view_get_user_content_manager(view);
    if (ucm == NULL) {
        return FALSE;
    }
    char *uuid = g_uuid_string_random();
    if (uuid == NULL) {
        return FALSE;
    }
    char *event = g_strconcat("wpmu-bridge-", uuid, NULL);
    g_free(uuid);
    char *relay = g_strconcat(RELAY_HEAD, event, RELAY_TAIL, NULL);
    char *shim = g_strconcat(SHIM_HEAD, event, SHIM_TAIL, NULL);
    g_free(event);

    // the real handler goes to the isolated world first; the page's world loses it only then
    gboolean ok = webkit_user_content_manager_register_script_message_handler_in_world(ucm, "external", WORLD);
    if (ok) {
        webkit_user_content_manager_unregister_script_message_handler(ucm, "external");
        WebKitUserScript *r = webkit_user_script_new_for_world(
            relay, WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, WORLD, NULL, NULL);
        WebKitUserScript *s = webkit_user_script_new(
            shim, WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, NULL, NULL);
        webkit_user_content_manager_add_script(ucm, r);
        webkit_user_content_manager_add_script(ucm, s);
        webkit_user_script_unref(r);
        webkit_user_script_unref(s);
    }
    g_free(relay);
    g_free(shim);
    return ok;
}

static gboolean onParentSet(GSignalInvocationHint *hint, guint n, const GValue *params, gpointer data) {
    (void)hint; (void)data;
    if (n < 1 || !G_VALUE_HOLDS_OBJECT(&params[0])) {
        return TRUE;
    }
    GObject *o = g_value_get_object(&params[0]);
    if (o == NULL || !WEBKIT_IS_WEB_VIEW(o) || g_object_get_data(o, "wpmu-frameguard") != NULL) {
        return TRUE;
    }
    g_object_set_data(o, "wpmu-frameguard", GINT_TO_POINTER(1));
    g_atomic_int_set(&state, guardWebView(WEBKIT_WEB_VIEW(o)) ? 1 : -1);
    return TRUE;
}

void wpmuFrameGuardHook(void) {
    GType widget = gtk_widget_get_type();
    g_type_class_ref(widget);
    guint id = g_signal_lookup("parent-set", widget);
    if (id == 0) {
        g_atomic_int_set(&state, -1);
        return;
    }
    g_signal_add_emission_hook(id, 0, onParentSet, NULL, NULL);
}

int wpmuFrameGuardState(void) { return g_atomic_int_get(&state); }
