//go:build linux && cgo

package main

/*
#cgo pkg-config: gtk+-3.0
#include <gtk/gtk.h>
#include <stdlib.h>
#include <string.h>

static gboolean wpmu_prefer_dark(gpointer data) {
    GtkSettings *s = gtk_settings_get_default();
    if (s != NULL) g_object_set(s, "gtk-application-prefer-dark-theme", GPOINTER_TO_INT(data) ? TRUE : FALSE, NULL);
    return G_SOURCE_REMOVE;
}

// wpmu_set_prefer_dark asks GTK (on its own thread) for the dark or light variant of the theme.
static void wpmu_set_prefer_dark(int dark) { g_idle_add(wpmu_prefer_dark, GINT_TO_POINTER(dark)); }

// wpmu_buttons_left reports whether gtk-decoration-layout puts the window buttons on the left
// ("close,minimize,maximize:menu"); -1 when it cannot be read.
static int wpmu_buttons_left(void) {
    GtkSettings *s = gtk_settings_get_default();
    if (s == NULL) return -1;
    gchar *layout = NULL;
    g_object_get(s, "gtk-decoration-layout", &layout, NULL);
    if (layout == NULL) return -1;
    int left = -1;
    gchar *colon = strchr(layout, ':');
    if (colon != NULL) {
        *colon = 0;
        left = (strstr(layout, "close") != NULL || strstr(layout, "maximize") != NULL || strstr(layout, "minimize") != NULL) ? 1 : 0;
    }
    g_free(layout);
    return left;
}
*/
import "C"

// linuxPreferDark asks GTK for the theme's dark or light variant (the window manager's decorations
// follow it where they are GTK's).
func linuxPreferDark(dark bool) {
	d := 0
	if dark {
		d = 1
	}
	C.wpmu_set_prefer_dark(C.int(d))
}

// linuxButtonSide follows gtk-decoration-layout; right when it says nothing.
func linuxButtonSide() string {
	if C.wpmu_buttons_left() == 1 {
		return "left"
	}
	return "right"
}

func setFrameColours(_ string, c titleBarColours) { linuxPreferDark(c.Dark) }
func showSystemMenu()                             {}
func titleBarInset() int                          { return 0 }
func titleBarDoubleClickNative() bool             { return false }
func windowsBuildNumber() int                     { return 0 }
