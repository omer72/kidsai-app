import Foundation
import Capacitor
import AVFoundation

/// AAC in an MPEG-4 file (.m4a). WKWebView's MediaRecorder can get stuck and
/// emit a few KB with a zero movie duration until the phone is restarted.
/// AVAudioRecorder writes one complete file instead.
@objc(KidsitVoiceRecorderPlugin)
public class KidsitVoiceRecorderPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KidsitVoiceRecorderPlugin"
    public let jsName = "KidsitVoiceRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelRecording", returnType: CAPPluginReturnPromise),
    ]

    private let settings: [String: Any] = [
        AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
        AVSampleRateKey: 44100,
        AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: 64000,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
    ]

    private var recorder: AVAudioRecorder?
    private var fileURL: URL?
    private var durationMs = 0
    private var interruptionObserver: NSObjectProtocol?

    @objc func startRecording(_ call: CAPPluginCall) {
        requestPermission { [weak self] granted in
            guard let self = self else {
                call.reject("FAILED_TO_RECORD")
                return
            }
            DispatchQueue.main.async {
                guard granted else {
                    call.reject("MISSING_PERMISSION")
                    return
                }
                do {
                    try self.activateSession()
                    self.discardFile()
                    let url = FileManager.default.temporaryDirectory
                        .appendingPathComponent("kidsit-\(UUID().uuidString).m4a")
                    let recorder = try AVAudioRecorder(url: url, settings: self.settings)
                    recorder.prepareToRecord()
                    guard recorder.record() else {
                        self.deactivateSession()
                        call.reject("FAILED_TO_RECORD")
                        return
                    }
                    self.recorder = recorder
                    self.fileURL = url
                    self.durationMs = 0
                    self.watchInterruptions()
                    call.resolve()
                } catch {
                    self.deactivateSession()
                    call.reject("FAILED_TO_RECORD", error.localizedDescription)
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
            self.unwatchInterruptions()
            self.deactivateSession()
            guard let url = self.fileURL, let data = try? Data(contentsOf: url), !data.isEmpty else {
                self.discardFile()
                call.resolve(["base64": "", "mimeType": "audio/mp4", "durationMs": 0])
                return
            }
            let payload: PluginCallResultData = [
                "base64": data.base64EncodedString(),
                "mimeType": "audio/mp4",
                "durationMs": self.durationMs,
            ]
            self.discardFile()
            call.resolve(payload)
        }
    }

    @objc func cancelRecording(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.resolve()
                return
            }
            self.finishRecorder()
            self.unwatchInterruptions()
            self.deactivateSession()
            self.discardFile()
            call.resolve()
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
    /// playback off the earpiece. allowBluetoothHFP lets a headset mic be used.
    private func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
            .playAndRecord,
            mode: .default,
            options: [.defaultToSpeaker, .allowBluetoothHFP]
        )
        try session.setActive(true)
    }

    private func deactivateSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Read the clock before stop. currentTime is 0 afterwards.
    private func finishRecorder() {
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

    private func watchInterruptions() {
        unwatchInterruptions()
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            self?.handleInterruption(notification)
        }
    }

    private func unwatchInterruptions() {
        if let observer = interruptionObserver {
            NotificationCenter.default.removeObserver(observer)
            interruptionObserver = nil
        }
    }

    /// A phone call stops the file cleanly. stopRecording still returns whatever
    /// was captured. We do not resume into a second segment.
    private func handleInterruption(_ notification: Notification) {
        guard
            let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let kind = AVAudioSession.InterruptionType(rawValue: raw),
            kind == .began
        else { return }
        finishRecorder()
    }
}
