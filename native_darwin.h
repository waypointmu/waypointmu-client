#ifndef WPMU_NATIVE_DARWIN_H
#define WPMU_NATIVE_DARWIN_H

// wpmuSetBadge puts n (0 = none) on the Dock icon.
void wpmuSetBadge(int n);
// wpmuHaveBundle reports whether the process runs from an app bundle (user notifications need one).
int wpmuHaveBundle(void);
// wpmuNotify posts a Notification Center banner; a click calls goNotifyClicked(session).
void wpmuNotify(const char *title, const char *body, const char *session);

#endif
