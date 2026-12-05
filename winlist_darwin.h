#ifndef WPMU_WINLIST_DARWIN_H
#define WPMU_WINLIST_DARWIN_H

// wpmuInstallWindowCycle takes Cmd-` and Cmd-Shift-` over from AppKit's own window cycling, which
// only knows this process's windows: they call goWindowCycle(1) and goWindowCycle(-1) instead.
// Returns 0 when AppKit has no such method to take over (the Window menu's items still work).
int wpmuInstallWindowCycle(void);

// wpmuSetWindowList replaces the window list at the end of the native Window menu: spec is one
// item per line, "action 0x1f title 0x1f checked" (action next, prev or raise). A click calls
// goWindowChoose(line index).
void wpmuSetWindowList(const char *spec);

// wpmuActivatePID hands the activation to the process pid (the active process may; macOS 14 and
// later want it yielded first).
void wpmuActivatePID(int pid);

#endif
