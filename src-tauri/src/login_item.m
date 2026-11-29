#import <Foundation/Foundation.h>
#import <ServiceManagement/ServiceManagement.h>

// Before macOS 13, launchd reads per-user LaunchAgents at GUI login.
static BOOL installLegacyLoginItem(NSString *bundleID, NSError **error) {
    NSFileManager *files = NSFileManager.defaultManager;
    NSURL *library = [files URLsForDirectory:NSLibraryDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *directory = [library URLByAppendingPathComponent:@"LaunchAgents" isDirectory:YES];
    if (![files createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:error]) {
        return NO;
    }
    NSURL *file = [directory URLByAppendingPathComponent:[bundleID stringByAppendingString:@".plist"]];
    if ([files fileExistsAtPath:file.path]) return YES;
    NSDictionary *agent = @{
        @"Label": bundleID,
        @"ProgramArguments": @[@"/usr/bin/open", @"-g", @"-b", bundleID],
        @"RunAtLoad": @YES,
        @"LimitLoadToSessionType": @"Aqua"
    };
    NSData *data = [NSPropertyListSerialization dataWithPropertyList:agent
        format:NSPropertyListXMLFormat_v1_0 options:0 error:error];
    return data && [data writeToURL:file options:NSDataWritingAtomic error:error];
}

void jump_station_register_login_item(void) {
    @autoreleasepool {
        NSBundle *bundle = NSBundle.mainBundle;
        NSURL *url = bundle.bundleURL;
        if (![bundle.bundleIdentifier isEqualToString:@"com.programow.jumpstation"] ||
            ![url.pathExtension isEqualToString:@"app"]) return;

        NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
        NSString *registered = @"didConfigureLoginItem";
        if ([defaults boolForKey:registered]) return;

        // Wait for the installed copy if the user opens the app directly from the DMG.
        NSNumber *readOnly = nil;
        if (![url getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:nil] ||
            readOnly.boolValue || [url.pathComponents containsObject:@"AppTranslocation"]) return;

        NSError *error = nil;
        if (@available(macOS 13.0, *)) {
            SMAppService *service = SMAppService.mainAppService;
            switch (service.status) {
                case SMAppServiceStatusEnabled:
                case SMAppServiceStatusRequiresApproval:
                    break;
                default:
                    if (![service registerAndReturnError:&error]) {
                        NSLog(@"Jump Station could not register for login: %@", error.localizedDescription);
                        return;
                    }
            }
        } else if (!installLegacyLoginItem(bundle.bundleIdentifier, &error)) {
            NSLog(@"Jump Station could not register for login: %@", error.localizedDescription);
            return;
        }
        // Once configured, leave subsequent changes in macOS Login Items to the user.
        [defaults setBool:YES forKey:registered];
    }
}
