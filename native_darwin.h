#ifndef WPMU_NATIVE_DARWIN_H
#define WPMU_NATIVE_DARWIN_H

// wpmuSetBadge puts n (0 = none) on the Dock icon.
void wpmuSetBadge(int n);
// wpmuHaveBundle reports whether the process runs from an app bundle (user notifications need one).
int wpmuHaveBundle(void);
// wpmuNotify posts a Notification Center banner; a click calls goNotifyClicked(session).
void wpmuNotify(const char *title, const char *body, const char *session);

// wpmuHelpAccessory makes this process an accessory app (no Dock icon, no menu bar of its own)
// once AppKit has launched it: the help window's process. Call before wails.Run.
void wpmuHelpAccessory(void);
// wpmuActivate brings this process and its window to the front (an accessory app is not activated
// when its window is shown).
void wpmuActivate(void);

// wpmuShowQuietly orders the main window front without activating this app.
void wpmuShowQuietly(void);

// wpmuTitleBarInset is the room in points the traffic lights need at the left of a page that runs
// under the title bar (the zoom button's right edge plus a margin); 0 without a window.
int wpmuTitleBarInset(void);
// wpmuTitleBarDoubleClick does what System Settings says a title-bar double-click does (zoom,
// minimise or nothing) to the main window.
void wpmuTitleBarDoubleClick(void);
// wpmuSetAppearance makes the app's windows dark (1) or light (0), so the native title bar parts
// (traffic lights, title) match the theme.
void wpmuSetAppearance(int dark);

#endif
