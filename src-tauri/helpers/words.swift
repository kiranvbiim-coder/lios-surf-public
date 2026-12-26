// The system's own recogniser for LiOS-Surf (docs/M-WORDS.md, way 1): a program of its own, so the app starts on systems
// without it. It only reads the sound file it is given. It fetches nothing except by `get`, which is the person's press.
// Every answer is one JSON object per line on the output.
import AVFoundation
import Foundation
import Speech

func say(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func stop(_ why: String) -> Never {
    say(["error": why])
    exit(1)
}

@available(macOS 26.0, *)
func transcriber(_ name: String) async -> SpeechTranscriber {
    let wanted = Locale(identifier: name)
    guard let locale = await SpeechTranscriber.supportedLocales.first(where: { $0.identifier(.bcp47) == wanted.identifier(.bcp47) })
    else { stop("This Mac has no words for that language.") }
    return SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
}

@available(macOS 26.0, *)
func run(_ args: [String]) async throws {
    switch (args.first, args.count) {
    case ("list", 1):
        guard SpeechTranscriber.isAvailable else { stop("This Mac has no words of its own.") }
        say(["languages": await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }.sorted(),
             "installed": await SpeechTranscriber.installedLocales.map { $0.identifier(.bcp47) }.sorted()])
    case ("get", 2):
        let t = await transcriber(args[1])
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [t]) { try await request.downloadAndInstall() }
        say(["done": true])
    case ("make", 3):
        let t = await transcriber(args[1])
        guard try await AssetInventory.assetInstallationRequest(supporting: [t]) == nil else { stop("That language is not on this Mac yet.") }
        let file = try AVAudioFile(forReading: URL(fileURLWithPath: args[2]))
        let analyzer = SpeechAnalyzer(modules: [t])
        let heard = Task {
            for try await result in t.results {
                say(["at": max(0, result.range.start.seconds), "text": String(result.text.characters)])
            }
        }
        if let last = try await analyzer.analyzeSequence(from: file) {
            try await analyzer.finalizeAndFinish(through: last)
        } else {
            await analyzer.cancelAndFinishNow()
        }
        try await heard.value
        say(["done": true])
    default:
        stop("list | get <language> | make <language> <file>")
    }
}

guard #available(macOS 26.0, *) else { stop("This Mac has no words of its own.") }
do { try await run(Array(CommandLine.arguments.dropFirst())) } catch {
    // The system's own sentence is for the log, not for the page.
    FileHandle.standardError.write(Data("lios-words: \(error)\n".utf8))
    stop("It did not work. The sound is still there.")
}
