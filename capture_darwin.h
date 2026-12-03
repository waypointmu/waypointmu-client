#ifndef WPMU_CAPTURE_DARWIN_H
#define WPMU_CAPTURE_DARWIN_H

// wpmuCaptureWindow renders the main window's web view as a PNG (WKWebView takeSnapshot: the app's
// own view, so no Screen Recording permission is involved). On success it returns the length and
// sets *png to a malloc'd buffer the caller frees; on failure it returns -1 and sets *err to a
// malloc'd message. It must not be called on the main thread (it waits for the main thread).
int wpmuCaptureWindow(void **png, char **err);

#endif
