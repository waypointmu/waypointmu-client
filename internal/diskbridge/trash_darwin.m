#import <Foundation/Foundation.h>
#include "trash_darwin.h"

int wpmuTrashItem(const char *path, char *out, int outlen) {
    @autoreleasepool {
        NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
        NSError *err = nil;
        NSURL *res = nil;
        if (![[NSFileManager defaultManager] trashItemAtURL:url resultingItemURL:&res error:&err]) return 0;
        if (res != nil && out != NULL && outlen > 0) {
            strlcpy(out, [[res path] fileSystemRepresentation], outlen);
        }
        return 1;
    }
}
