#ifndef WPMU_TRASH_DARWIN_H
#define WPMU_TRASH_DARWIN_H

// wpmuTrashItem moves the file at path to the user's Trash; 1 on success, 0 on failure.
int wpmuTrashItem(const char *path);

#endif
