import Foundation
import Capacitor
import AVFoundation
import CoreMedia

/// Duration of a finalized m4a. AVAudioFile reads the sample count from the
/// file header, so it does not wait for AVURLAsset to load. Asset duration
/// and the recorder clock are fallbacks. A file with audio bytes never
/// reports 0: 128kbps is about 16 bytes per millisecond.
private func durationMsOfFile(_ url: URL, byteCount: Int, fallbackSeconds: TimeInterval) -> Int {
    if let audioFile = try? AVAudioFile(forReading: url) {
        let rate = audioFile.processingFormat.sampleRate
        if rate > 0, audioFile.length > 0 {
            let ms = Int((Double(audioFile.length) / rate * 1000).rounded())
            if ms > 0 { return ms }
        }
    }
    let seconds = CMTimeGetSeconds(AVURLAsset(url: url).duration)
    if seconds.isFinite, seconds > 0 {
        return Int((seconds * 1000).rounded())
    }
    if fallbackSeconds.isFinite, fallbackSeconds > 0 {
        return Int((fallbackSeconds * 1000).rounded())
    }
    if byteCount > 0 {
        return max(1, byteCount / 16)
    }
    return 0
}

/// AAC in an MPEG-4 file (.m4a). WKWebView's MediaRecorder can get stuck and
/// emit a few KB with a zero movie duration until the phone is restarted.
/// AVAudioRecorder writes one complete file instead.
@objc(KidsitVoiceRecorderPlugin)
public class KidsitVoiceRecorderPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioRecorderDelegate {
    public let identifier = "KidsitVoiceRecorderPlugin"
    public let jsName = "KidsitVoiceRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelRecording", returnType: CAPPluginReturnPromise),
    ]

    /// 128kbps mono AAC is about 16KB/s, so a one-word take is several KB.
    /// The web recorder has no cap; three minutes matches a long story and
    /// stops a hold that never releases.
    private let maxRecordingSeconds: TimeInterval = 180
    private let settings: [String: Any] = [
        AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
        AVSampleRateKey: 44100,
        AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: 128_000,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
    ]

    private var recorder: AVAudioRecorder?
    private var fileURL: URL?
    private var recording = false
    private var endingForUser = false
    private var fallbackSeconds: TimeInterval = 0
    private var finishHandler: (() -> Void)?
    private var finishTimeout: DispatchWorkItem?
    private var observers: [NSObjectProtocol] = []

    @objc func startRecording(_ call: CAPPluginCall) {
        if recording {
            call.reject("Already recording", "ALREADY_RECORDING")
            return
        }
        // A phone call or the 3-minute cap may have left a finished file.
        // The next start owns the mic; the old take is not returned twice.
        discardFile()
        recording = true
        endingForUser = false
        requestPermission { [weak self] granted in
            DispatchQueue.main.async {
                guard let self = self else {
                    call.reject("Recording failed", "FAILED_TO_RECORD")
                    return
                }
                guard self.recording else {
                    call.reject("Recording failed", "FAILED_TO_RECORD")
                    return
                }
                guard granted else {
                    self.recording = false
                    call.reject("Microphone permission denied", "MISSING_PERMISSION")
                    return
                }
                do {
                    try self.activateSession()
                    self.discardFile()
                    let url = FileManager.default.temporaryDirectory
                        .appendingPathComponent("kidsit-\(UUID().uuidString).m4a")
                    let recorder = try AVAudioRecorder(url: url, settings: self.settings)
                    recorder.delegate = self
                    recorder.prepareToRecord()
                    guard recorder.record(forDuration: self.maxRecordingSeconds) else {
                        self.recording = false
                        self.deactivateSession()
                        call.reject("Recording failed", "FAILED_TO_RECORD")
                        return
                    }
                    self.recorder = recorder
                    self.fileURL = url
                    self.watchSession()
                    call.resolve()
                } catch {
                    self.recording = false
                    self.deactivateSession()
                    call.reject("Recording failed", "FAILED_TO_RECORD")
                }
            }
        }
    }

    @objc func stopRecording(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.resolve(["base64": "", "mimeType": "audio/mp4", "durationMs": 0])
                return
            }
            self.stopRecorderAndWait {
                let fallback = self.fallbackSeconds
                self.unwatchSession()
                self.deactivateSession()
                self.recording = false
                let url = self.fileURL
                self.fileURL = nil
                DispatchQueue.global(qos: .userInitiated).async {
                    let data = url.flatMap { try? Data(contentsOf: $0) } ?? Data()
                    let ms = url.map {
                        durationMsOfFile($0, byteCount: data.count, fallbackSeconds: fallback)
                    } ?? 0
                    if let url {
                        try? FileManager.default.removeItem(at: url)
                    }
                    let payload: PluginCallResultData = [
                        "base64": data.isEmpty ? "" : data.base64EncodedString(),
                        "mimeType": "audio/mp4",
                        "durationMs": ms,
                    ]
                    DispatchQueue.main.async {
                        call.resolve(payload)
                    }
                }
            }
        }
    }

    @objc func cancelRecording(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.resolve()
                return
            }
            self.finishRecorder()
            self.unwatchSession()
            self.deactivateSession()
            self.recording = false
            let url = self.fileURL
            self.fileURL = nil
            DispatchQueue.global(qos: .userInitiated).async {
                if let url { try? FileManager.default.removeItem(at: url) }
                DispatchQueue.main.async { call.resolve() }
            }
        }
    }

    public func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.finishHandler != nil {
                self.fireFinish()
                return
            }
            guard !self.endingForUser else { return }
            // record(forDuration:) hit the 3-minute cap. The file stays for stop().
            if self.recorder === recorder { self.recorder = nil }
            self.recording = false
            self.notifyListeners("recordingEnded", data: ["reason": "maxDuration"])
        }
    }

    public func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.endingForUser = true
            if recorder.currentTime > 0 { self.fallbackSeconds = recorder.currentTime }
            recorder.stop()
            if self.recorder === recorder { self.recorder = nil }
            self.recording = false
            self.unwatchSession()
            self.deactivateSession()
            self.notifyListeners("recordingEnded", data: [
                "reason": "error",
                "code": "FAILED_TO_RECORD",
            ])
        }
    }

    private func requestPermission(_ done: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission { done($0) }
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission { done($0) }
        }
    }

    /// playAndRecord is what the mic needs. defaultToSpeaker keeps later
    /// playback off the earpiece. allowBluetoothHFP is the iOS 26 SDK name;
    /// older compilers still have allowBluetooth.
    private func sessionOptions() -> AVAudioSession.CategoryOptions {
        var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
        #if compiler(>=6.2)
        options.insert(.allowBluetoothHFP)
        #else
        options.insert(.allowBluetooth)
        #endif
        return options
    }

    private func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: sessionOptions())
        try session.setActive(true)
    }

    private func deactivateSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Always stop, then wait until audioRecorderDidFinishRecording (or 1s).
    /// An interruption pauses the recorder, so isRecording is false and a
    /// gated stop() would leave the m4a unfinished. Reading the file before
    /// the delegate runs also reports a 0 duration.
    private func stopRecorderAndWait(_ done: @escaping () -> Void) {
        endingForUser = true
        guard let recorder = recorder else {
            done()
            return
        }
        if recorder.currentTime > 0 {
            fallbackSeconds = recorder.currentTime
        }
        finishHandler = done
        let timeout = DispatchWorkItem { [weak self] in self?.fireFinish() }
        finishTimeout = timeout
        recorder.stop()
        self.recorder = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: timeout)
    }

    private func fireFinish() {
        finishTimeout?.cancel()
        finishTimeout = nil
        let handler = finishHandler
        finishHandler = nil
        handler?()
    }

    private func finishRecorder() {
        endingForUser = true
        guard let recorder = recorder else { return }
        recorder.stop()
        self.recorder = nil
    }

    private func discardFile() {
        if let url = fileURL {
            try? FileManager.default.removeItem(at: url)
        }
        fileURL = nil
    }

    private func watchSession() {
        unwatchSession()
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: session,
            queue: .main
        ) { [weak self] notification in
            self?.handleInterruption(notification)
        })
        observers.append(center.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: session,
            queue: .main
        ) { [weak self] notification in
            self?.handleRouteChange(notification)
        })
        observers.append(center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification,
            object: session,
            queue: .main
        ) { [weak self] _ in
            self?.endFromSystem("mediaServicesReset")
        })
    }

    private func unwatchSession() {
        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
        observers.removeAll()
    }

    /// A phone call stops the file cleanly and tells JS to leave the
    /// recording screen. We do not resume into a second segment.
    private func handleInterruption(_ notification: Notification) {
        guard
            let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let kind = AVAudioSession.InterruptionType(rawValue: raw),
            kind == .began
        else { return }
        endFromSystem("interrupted")
    }

    /// Headphones unplugged, or no route left. Other route changes (a new
    /// device appearing when the session starts) are left alone so recording
    /// does not stop itself.
    private func handleRouteChange(_ notification: Notification) {
        guard
            let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            let reason = AVAudioSession.RouteChangeReason(rawValue: raw)
        else { return }
        switch reason {
        case .oldDeviceUnavailable, .noSuitableRouteForCategory:
            endFromSystem("routeChange")
        default:
            break
        }
    }

    private func endFromSystem(_ reason: String) {
        guard recording || recorder != nil else { return }
        // Notify only after the file is finalized, so stop() does not read
        // a half-written m4a. The take stays until stop() returns it once.
        stopRecorderAndWait { [weak self] in
            guard let self = self else { return }
            self.recording = false
            self.notifyListeners("recordingEnded", data: ["reason": reason])
        }
    }
}
