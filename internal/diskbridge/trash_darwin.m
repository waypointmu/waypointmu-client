#import <Foundation/Foundation.h>
#include "trash_darwin.h"

int wpmuTrashItem(const char *path) {
    @autoreleasepool {
        NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
        NSError *err = nil;
        return [[NSFileManager defaultManager] trashItemAtURL:url resultingItemURL:nil error:&err] ? 1 : 0;
    }
}
