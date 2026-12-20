// wpmuAnnounce posts NSAccessibilityAnnouncementRequestedNotification with the text and a priority (0 low, 1 medium, 2 high).
// It returns 1 when the request was handed to the main thread, 0 when it could not be (empty text, no application yet).
int wpmuAnnounce(const char *text, int priority);
