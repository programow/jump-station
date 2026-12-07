#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <Vision/Vision.h>

// Both still images and live camera frames use the full field of view.
static NSArray<NSString *> *readQRs(VNImageRequestHandler *handler) {
    VNDetectBarcodesRequest *request = [VNDetectBarcodesRequest new];
    request.symbologies = @[VNBarcodeSymbologyQR];
    if (![handler performRequests:@[request] error:nil]) return nil;
    NSMutableArray *codes = [NSMutableArray array];
    for (VNBarcodeObservation *barcode in request.results) {
        if (!barcode.payloadStringValue.length) return nil;
        [codes addObject:barcode.payloadStringValue];
    }
    return codes;
}

typedef void (*ScanResult)(void *context, const char *json, const char *error);
static void deliver(ScanResult callback, void *context, NSArray *codes, NSString *error) {
    NSString *json = nil;
    if (codes) {
        NSData *data = [NSJSONSerialization dataWithJSONObject:codes options:0 error:nil];
        json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    }
    callback(context, json.UTF8String, error.UTF8String);
}

void js_read_qr_image(const unsigned char *bytes, size_t len, ScanResult callback, void *context) {
    @autoreleasepool {
        NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:len freeWhenDone:NO];
        deliver(callback, context, readQRs([[VNImageRequestHandler alloc] initWithData:data options:@{}]), nil);
    }
}

@interface JSQRScanner : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
@property(nonatomic, strong) NSPanel *sheet;
@property(nonatomic, strong) AVCaptureSession *session;
@property(nonatomic, strong) dispatch_queue_t sessionQueue;
@property(nonatomic) ScanResult completion;
@property(nonatomic) void *context;
@property(nonatomic) double lastFrame;
@end

// Only accessed on the main queue. One sheet owns one capture session.
static JSQRScanner *activeScanner;
@implementation JSQRScanner

- (void)finish:(NSArray *)codes error:(NSString *)error {
    ScanResult completion = self.completion;
    if (activeScanner != self || !completion) return;
    self.completion = NULL;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [self.sheet.sheetParent endSheet:self.sheet];
    [self.sheet orderOut:nil];
    AVCaptureSession *session = self.session;
    dispatch_async(self.sessionQueue, ^{ [session stopRunning]; });
    deliver(completion, self.context, codes, error);
    activeScanner = nil;
}

- (void)cancel:(id)sender { [self finish:nil error:nil]; }

- (void)sessionFailed:(NSNotification *)notification {
    dispatch_async(dispatch_get_main_queue(), ^{
        [self finish:nil error:@"The camera disconnected or stopped. Reconnect it and try again."];
    });
}

- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)buffer
       fromConnection:(AVCaptureConnection *)connection {
    @autoreleasepool {
        double time = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(buffer));
        if (time >= self.lastFrame && time - self.lastFrame < 0.25) return;
        self.lastFrame = time;
        CVPixelBufferRef pixels = CMSampleBufferGetImageBuffer(buffer);
        if (!pixels) return;
        NSArray *codes = readQRs([[VNImageRequestHandler alloc] initWithCVPixelBuffer:pixels options:@{}]);
        if (codes.count) dispatch_async(dispatch_get_main_queue(), ^{ [self finish:codes error:nil]; });
    }
}

- (void)startCameraInView:(NSView *)view {
    AVCaptureDevice *camera = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
    if (!camera) {
        [self finish:nil error:@"No camera found. Connect a camera or import a QR image."];
        return;
    }
    AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:camera error:nil];
    AVCaptureSession *session = [AVCaptureSession new];
    AVCaptureVideoDataOutput *output = [AVCaptureVideoDataOutput new];
    if (!input || ![session canAddInput:input]) {
        [self finish:nil error:@"Could not open the camera. Check camera access or import a QR image."];
        return;
    }
    [session addInput:input];
    if (![session canAddOutput:output]) {
        [self finish:nil error:@"This camera could not provide video. Try importing a QR image."];
        return;
    }
    if ([session canSetSessionPreset:AVCaptureSessionPreset1280x720])
        session.sessionPreset = AVCaptureSessionPreset1280x720;
    output.alwaysDiscardsLateVideoFrames = YES;
    [output setSampleBufferDelegate:self queue:dispatch_queue_create("jumpstation.qr.frames", DISPATCH_QUEUE_SERIAL)];
    [session addOutput:output];
    self.session = session;
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(sessionFailed:)
        name:AVCaptureSessionRuntimeErrorNotification object:session];
    AVCaptureVideoPreviewLayer *layer = [AVCaptureVideoPreviewLayer layerWithSession:session];
    layer.videoGravity = AVLayerVideoGravityResizeAspect;
    view.layer = layer;
    view.wantsLayer = YES;
    dispatch_async(self.sessionQueue, ^{ [session startRunning]; });
}

- (void)present:(NSWindow *)parent {
    self.sessionQueue = dispatch_queue_create("jumpstation.qr.session", DISPATCH_QUEUE_SERIAL);
    self.sheet = [[NSPanel alloc] initWithContentRect:NSMakeRect(0,0,480,332)
        styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    self.sheet.title = @"Scan authenticator QR";
    NSView *preview = [[NSView alloc] initWithFrame:NSMakeRect(0,62,480,270)];
    [self.sheet.contentView addSubview:preview];
    NSTextField *label = [NSTextField wrappingLabelWithString:@"Show the whole QR code to the camera."];
    label.frame = NSMakeRect(16,12,348,34);
    [self.sheet.contentView addSubview:label];
    NSButton *cancel = [NSButton buttonWithTitle:@"Cancel" target:self action:@selector(cancel:)];
    cancel.frame = NSMakeRect(378,15,90,30);
    cancel.keyEquivalent = @"\033";
    [self.sheet.contentView addSubview:cancel];
    [parent beginSheet:self.sheet completionHandler:nil];
    if (@available(macOS 10.14, *)) {
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL allowed) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (activeScanner != self) return;
                if (allowed) {
                    [self startCameraInView:preview];
                } else {
                    [self finish:nil error:@"Allow Jump Station in System Settings → Privacy & Security → Camera, or import a QR image."];
                }
            });
        }];
    } else {
        [self startCameraInView:preview];
    }
}
@end

void js_scan_camera(NSWindow *parent, ScanResult callback, void *context) {
    if (!parent.visible || parent.attachedSheet || activeScanner) {
        deliver(callback, context, nil, @"Open the overlay and close any other dialog to scan.");
        return;
    }
    activeScanner = [JSQRScanner new];
    activeScanner.completion = callback;
    activeScanner.context = context;
    [activeScanner present:parent];
}

void js_cancel_camera(void) {
    if (NSThread.isMainThread) [activeScanner cancel:nil];
    else dispatch_async(dispatch_get_main_queue(), ^{ [activeScanner cancel:nil]; });
}
