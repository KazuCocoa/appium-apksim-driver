// A single-window recorder for managed ApkSim launches on macOS 15+.
// ScreenCaptureKit writes the MP4. stdout signals readiness, stdin EOF
// or a line requests finalization, and the delegate confirms file closure.
import AppKit
import AVFoundation
import Foundation
import ScreenCaptureKit

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

@available(macOS 15.0, *)
final class Recorder: NSObject, SCRecordingOutputDelegate, SCStreamDelegate {
    var stream: SCStream?

    @MainActor
    func start() async throws {
        let arguments = CommandLine.arguments
        let owners = Set(arguments[1].split(separator: ",").compactMap { Int32($0) })
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let matches = content.windows.filter {
            $0.windowLayer == 0 && owners.contains($0.owningApplication?.processID ?? -1)
        }
        guard matches.count == 1, let window = matches.first else {
            fail("Expected exactly one visible window owned by this ApkSim process")
        }
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let config = SCStreamConfiguration()
        let size = arguments[3].split(separator: "x").compactMap { Int($0) }
        let scale = CGFloat(filter.pointPixelScale)
        config.width = size.isEmpty ? Int(window.frame.width * scale) / 2 * 2 : size[0]
        config.height = size.isEmpty ? Int(window.frame.height * scale) / 2 * 2 : size[1]
        config.minimumFrameInterval = CMTime(value: 1, timescale: Int32(arguments[4])!)
        config.showsCursor = false
        config.capturesAudio = false
        let output = SCRecordingOutputConfiguration()
        output.outputURL = URL(fileURLWithPath: arguments[2])
        output.outputFileType = .mp4
        output.videoCodecType = .h264
        let capture = SCStream(filter: filter, configuration: config, delegate: self)
        stream = capture
        try capture.addRecordingOutput(SCRecordingOutput(configuration: output, delegate: self))
        try await capture.startCapture()
    }

    func recordingOutputDidStartRecording(_ output: SCRecordingOutput) {
        FileHandle.standardOutput.write(Data("ready\n".utf8))
        DispatchQueue.global().async {
            _ = readLine()
            Task {
                do { try await self.stream?.stopCapture() }
                catch { fail(error.localizedDescription) }
            }
        }
    }

    func recordingOutput(_ output: SCRecordingOutput, didFailWithError error: Error) {
        fail(error.localizedDescription)
    }

    func recordingOutputDidFinishRecording(_ output: SCRecordingOutput) { exit(0) }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        fail(error.localizedDescription)
    }
}

guard #available(macOS 15.0, *) else { fail("Window recording requires macOS 15 or newer") }
if CommandLine.arguments.contains("--check") {
    exit(CGPreflightScreenCaptureAccess() ? 0 : 77)
}
guard CGPreflightScreenCaptureAccess() else {
    fail("Screen recording access is required for window capture. Use headless mode or grant access.")
}
// Keep the main thread alive for AppKit while ScreenCaptureKit resolves the window.
let application = NSApplication.shared
application.setActivationPolicy(.prohibited)
let recorder = Recorder()
Task {
    do { try await recorder.start() }
    catch { fail(error.localizedDescription) }
}
application.run()
