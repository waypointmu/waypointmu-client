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

#endif
