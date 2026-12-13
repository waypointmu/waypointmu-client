// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef WPMU_FRAMEGUARD_LINUX_H
#define WPMU_FRAMEGUARD_LINUX_H

// wpmuFrameGuardHook arranges for the Wails web view to be guarded the moment it is put in its
// window (before the page is asked for). It runs once, early, and needs no GTK yet.
void wpmuFrameGuardHook(void);

// wpmuFrameGuardState: 0 not decided yet, 1 the web view is guarded, -1 it could not be.
int wpmuFrameGuardState(void);

#endif
