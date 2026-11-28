import Foundation
import Capacitor
import AVFoundation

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
    private var durationMs = 0
    private var recording = false
    private var endingForUser = false
    private var observers: [NSObjectProtocol] = []

    @objc func startRecording(_ call: CAPPluginCall) {
        if recording {
            call.reject("Already recording", "ALREADY_RECORDING")
            return
        }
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
                    guard recorder.record(for: self.maxRecordingSeconds) else {
                        self.recording = false
                        self.deactivateSession()
                        call.reject("Recording failed", "FAILED_TO_RECORD")
                        return
                    }
                    self.recorder = recorder
                    self.fileURL = url
                    self.durationMs = 0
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
            self.finishRecorder()
            self.unwatchSession()
            self.deactivateSession()
            self.recording = false
            let url = self.fileURL
            let ms = self.durationMs
            self.fileURL = nil
            DispatchQueue.global(qos: .userInitiated).async {
                let data = url.flatMap { try? Data(contentsOf: $0) } ?? Data()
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
            guard let self = self, !self.endingForUser, self.recording else { return }
            let ms = Int((recorder.currentTime * 1000).rounded())
            self.durationMs = ms > 0 ? ms : Int(self.maxRecordingSeconds * 1000)
            self.recorder = nil
            self.notifyListeners("recordingEnded", data: ["reason": "maxDuration"])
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

    /// Read the clock before stop. currentTime is 0 afterwards.
    private func finishRecorder() {
        endingForUser = true
        guard let recorder = recorder else { return }
        if recorder.isRecording {
            durationMs = Int((recorder.currentTime * 1000).rounded())
            recorder.stop()
        }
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
        guard recording else { return }
        finishRecorder()
        notifyListeners("recordingEnded", data: ["reason": reason])
    }
}
