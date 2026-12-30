// Installs an already-approved, independently signed update through Sparkle's external-bundle API.
#import <Cocoa/Cocoa.h>
#import <Sparkle/Sparkle.h>
#import <signal.h>

#ifndef PENSIVE_BUNDLE_ID
#define PENSIVE_BUNDLE_ID @"com.reader.desktop"
#endif

@interface Installer : NSObject <SPUUserDriver, SPUUpdaterDelegate>
@property(nonatomic, strong) SPUUpdater *updater;
@property(nonatomic, strong) NSBundle *target;
@property(nonatomic, copy) NSString *feed;
@property(nonatomic, copy) NSString *expectedVersion;
@property(nonatomic, copy) NSString *profile;
@property(nonatomic, copy) NSString *statusFile;
@property(nonatomic) BOOL finished;
@property(nonatomic) BOOL installationAuthorized;
@property(nonatomic) BOOL verifyingInstalledBundle;
@end

@implementation Installer
- (void)emit:(NSString *)phase message:(NSString *)message {
    NSDictionary *event = @{@"phase":phase, @"message":message ?: @""};
    NSData *data = [NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
    if (data) {
        [data writeToFile:self.statusFile atomically:YES];
        NSString *line = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        fprintf(stdout, "%s\n", line.UTF8String);
        fflush(stdout);
    }
}
- (BOOL)targetIsRunning {
    for (NSRunningApplication *running in [NSRunningApplication runningApplicationsWithBundleIdentifier:self.target.bundleIdentifier]) {
        if (!running.terminated && [running.bundleURL.URLByResolvingSymlinksInPath isEqual:self.target.bundleURL.URLByResolvingSymlinksInPath]) return YES;
    }
    return NO;
}
- (void)finish:(BOOL)success message:(NSString *)message {
    if (self.finished) return;
    self.finished = YES;
    [self emit:success ? @"installed" : @"failed" message:message];
    // Sparkle may already have closed the reader. Relaunch its exact bundle with the
    // same profile, including on a recoverable failed installation after termination.
    if (self.profile.length && ![self targetIsRunning]) {
        NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
        config.arguments = @[@"--data-dir", self.profile];
        config.activates = YES;
        [[NSWorkspace sharedWorkspace] openApplicationAtURL:self.target.bundleURL configuration:config completionHandler:^(NSRunningApplication *app, NSError *error) {
            if (error) [self emit:@"failed" message:[@"Could not relaunch Pensive: " stringByAppendingString:error.localizedDescription]];
            exit(success && !error ? 0 : 1);
        }];
    } else {
        dispatch_async(dispatch_get_main_queue(), ^{ exit(success ? 0 : 1); });
    }
}
// Sparkle's external-bundle driver can finish replacement after the Electron host
// exits without delivering the final UI callback. Observe the signed replacement
// itself, then relaunch only once its expected version and code signature are intact.
- (void)checkInstalledBundle {
    if (!self.installationAuthorized || self.finished || self.verifyingInstalledBundle || [self targetIsRunning]) return;
    NSString *plist = [self.target.bundlePath stringByAppendingPathComponent:@"Contents/Info.plist"];
    NSDictionary *info = [NSDictionary dictionaryWithContentsOfFile:plist];
    if (![info[@"CFBundleVersion"] isEqualToString:self.expectedVersion] || ![info[@"CFBundleIdentifier"] isEqualToString:PENSIVE_BUNDLE_ID]) return;
    self.verifyingInstalledBundle = YES;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        NSTask *task = [NSTask new];
        task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/codesign"];
        task.arguments = @[@"--verify", @"--deep", @"--strict", self.target.bundlePath];
        task.standardOutput = [NSFileHandle fileHandleWithNullDevice];
        task.standardError = [NSFileHandle fileHandleWithNullDevice];
        BOOL valid = [task launchAndReturnError:nil];
        if (valid) {
            [task waitUntilExit];
            valid = task.terminationStatus == 0;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            self.verifyingInstalledBundle = NO;
            if (valid) [self finish:YES message:@"Update installed."];
        });
    });
}
- (NSString *)feedURLStringForUpdater:(SPUUpdater *)updater { return self.feed; }
- (BOOL)updaterShouldRelaunchApplication:(SPUUpdater *)updater { return NO; }
- (BOOL)updater:(SPUUpdater *)updater shouldProceedWithUpdate:(SUAppcastItem *)item updateCheck:(SPUUpdateCheck)check error:(NSError *__autoreleasing *)error {
    if ([item.versionString isEqualToString:self.expectedVersion]) return YES;
    if (error) *error = [NSError errorWithDomain:@"PensiveUpdate" code:1 userInfo:@{NSLocalizedDescriptionKey:@"Unexpected update version."}];
    return NO;
}
- (void)showUpdatePermissionRequest:(SPUUpdatePermissionRequest *)request reply:(void (^)(SUUpdatePermissionResponse *))reply {
    reply([[SUUpdatePermissionResponse alloc] initWithAutomaticUpdateChecks:NO sendSystemProfile:NO]);
}
- (void)showUserInitiatedUpdateCheckWithCancellation:(void (^)(void))cancellation { [self emit:@"preparing" message:@"Preparing verified update…"]; }
- (void)showUpdateFoundWithAppcastItem:(SUAppcastItem *)item state:(SPUUserUpdateState *)state reply:(void (^)(SPUUserUpdateChoice))reply {
    if (item.informationOnlyUpdate || ![item.versionString isEqualToString:self.expectedVersion]) {
        reply(SPUUserUpdateChoiceSkip);
        [self finish:NO message:@"Unexpected update version."];
        return;
    }
    // This separate process is created only after the user chooses Update & Relaunch.
    reply(SPUUserUpdateChoiceInstall);
}
- (void)showUpdateReleaseNotesWithDownloadData:(SPUDownloadData *)data {}
- (void)showUpdateReleaseNotesFailedToDownloadWithError:(NSError *)error {}
- (void)showUpdateNotFoundWithError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
    acknowledgement();
    [self finish:NO message:error.localizedDescription];
}
- (void)showUpdaterError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
    acknowledgement();
    [self finish:NO message:error.localizedDescription];
}
- (void)showDownloadInitiatedWithCancellation:(void (^)(void))cancellation {}
- (void)showDownloadDidReceiveExpectedContentLength:(uint64_t)length {}
- (void)showDownloadDidReceiveDataOfLength:(uint64_t)length {}
- (void)showDownloadDidStartExtractingUpdate { [self emit:@"preparing" message:@"Verifying and extracting update…"]; }
- (void)showExtractionReceivedProgress:(double)progress {}
- (void)showReadyToInstallAndRelaunch:(void (^)(SPUUserUpdateChoice))reply {
    self.installationAuthorized = YES;
    [self emit:@"ready" message:@"Installing update…"];
    reply(SPUUserUpdateChoiceInstall);
}
- (void)showInstallingUpdateWithApplicationTerminated:(BOOL)terminated retryTerminatingApplication:(void (^)(void))retry {
    self.installationAuthorized = YES;
    [self emit:@"installing" message:@"Installing update…"];
}
- (void)showUpdateInstalledAndRelaunched:(BOOL)relaunched acknowledgement:(void (^)(void))acknowledgement {
    acknowledgement();
    [self finish:YES message:@"Update installed."];
}
- (void)dismissUpdateInstallation {}
- (void)updater:(SPUUpdater *)updater didAbortWithError:(NSError *)error {
    [self finish:NO message:error.localizedDescription];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 6) return 2;
        signal(SIGPIPE, SIG_IGN);
        NSApplication *application = [NSApplication sharedApplication];
        [application setActivationPolicy:NSApplicationActivationPolicyAccessory];
        Installer *installer = [Installer new];
        installer.target = [NSBundle bundleWithPath:@(argv[1])];
        installer.feed = @(argv[2]);
        installer.expectedVersion = @(argv[3]);
        installer.profile = @(argv[4]);
        installer.statusFile = @(argv[5]);
        NSURL *url = [NSURL URLWithString:installer.feed];
        if (![installer.target.bundleIdentifier isEqualToString:PENSIVE_BUNDLE_ID] ||
            ![url.scheme isEqualToString:@"http"] || ![url.host isEqualToString:@"127.0.0.1"] ||
            !url.port || url.user || url.password) return 2;
        installer.updater = [[SPUUpdater alloc] initWithHostBundle:installer.target applicationBundle:installer.target userDriver:installer delegate:installer];
        installer.updater.automaticallyChecksForUpdates = NO;
        installer.updater.automaticallyDownloadsUpdates = NO;
        NSError *error = nil;
        if (![installer.updater startUpdater:&error]) {
            [installer emit:@"failed" message:error.localizedDescription];
            return 1;
        }
        [installer.updater checkForUpdates];
        [NSTimer scheduledTimerWithTimeInterval:1.0 repeats:YES block:^(NSTimer *timer) {
            [installer checkInstalledBundle];
        }];
        [application run];
        return installer.finished ? 0 : 1;
    }
}
