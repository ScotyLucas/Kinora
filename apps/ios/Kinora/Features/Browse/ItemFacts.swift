import Foundation
import KinoraKit

/// One fact of the detail page's "Információk" block: what the file holds, short enough for a tile.
/// Shared by the iPhone/iPad and the Apple TV detail pages.
struct InfoFact: Identifiable {
    var id: String { title }
    var icon: String
    var title: String
    var lines: [String]

    /// The film's or episode's facts; a series or season has none (its episodes carry them).
    static func facts(for item: Item) -> [InfoFact] {
        guard item.kind == .movie || item.kind == .episode else { return [] }
        var out: [InfoFact] = []
        if let runtime = Format.runtime(item.runtimeSec) {
            var lines = [runtime]
            if let end = endTime(item) { lines.append(L("Vége: {0}", end)) }
            out.append(InfoFact(icon: "clock", title: L("Időtartam"), lines: lines))
        }
        let video = TrackText.video(item)
        if !video.isEmpty { out.append(InfoFact(icon: "tv", title: L("Kép"), lines: [video.joined(separator: " · ")])) }
        let audio = TrackText.audioLanguages(item)
        if !audio.isEmpty { out.append(InfoFact(icon: "speaker.wave.2", title: L("Hang"), lines: summary(audio))) }
        if item.streams != nil {
            let subs = TrackText.subtitleLanguages(item)
            out.append(InfoFact(icon: "captions.bubble", title: L("Felirat"),
                                lines: subs.isEmpty ? [L("Nincs felirat")] : summary(subs)))
        }
        return out
    }

    /// "Magyar, Angol" and "+3 további" on a second line, so a tile keeps its size.
    private static func summary(_ names: [String]) -> [String] {
        let shown = names.prefix(2).joined(separator: ", ")
        return names.count > 2 ? [shown, L("+{0} további", names.count - 2)] : [shown]
    }

    /// The clock time the film ends if started (or resumed) now: "21:45".
    private static func endTime(_ item: Item) -> String? {
        guard let len = item.runtimeSec, len > 0 else { return nil }
        let left = len - (item.progress != nil ? item.userData?.position ?? 0 : 0)
        // in the app's language, like the words around it ("Ends at 5:24 PM", not "Ends at du. 5:24")
        return Date.now.addingTimeInterval(left).formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(TrackText.locale))
    }
}

/// The file's tracks put into words.
enum TrackText {
    /// Language names follow the app's language, not the device's.
    static var locale: Locale { Language.shared.locale }

    static func streams(_ item: Item, _ type: String) -> [MediaStream] {
        (item.streams ?? []).filter { $0.type == type }
    }

    /// "4K · HEVC"
    static func video(_ item: Item) -> [String] {
        var parts: [String] = []
        if let w = item.width, let h = item.height, w > 0, h > 0 { parts.append(Format.resolution(w, h)) }
        if let codec = streams(item, "video").first?.codec, !codec.isEmpty { parts.append(codecName(codec)) }
        return parts
    }

    /// Each language once, in the file's order.
    static func audioLanguages(_ item: Item) -> [String] {
        unique(streams(item, "audio").map { TrackLabel.language($0.lang, locale: locale) ?? L("{0}. hangsáv", $0.typeIndex + 1) })
    }

    static func subtitleLanguages(_ item: Item) -> [String] {
        unique(streams(item, "subtitle").map { TrackLabel.language($0.lang, locale: locale) ?? L("{0}. felirat", $0.typeIndex + 1) })
    }

    /// "Angol · AC3 5.1"
    static func audio(_ s: MediaStream) -> String { TrackLabel.audio(s, locale: locale) }

    /// "Magyar · kényszerített · SRT"
    static func subtitle(_ s: MediaStream) -> String {
        var parts = [TrackLabel.language(s.lang, locale: locale) ?? L("{0}. felirat", s.typeIndex + 1)]
        if let t = s.title, !t.isEmpty, t != parts[0] { parts.append(t) }
        if s.forced == true { parts.append(L("kényszerített")) }
        if let c = s.codec, !c.isEmpty { parts.append(c.uppercased()) }
        return parts.joined(separator: " · ")
    }

    static func codecName(_ codec: String) -> String {
        switch codec.lowercased() {
        case "h264", "avc", "avc1": "H.264"
        case "hevc", "h265", "hvc1": "HEVC"
        default: codec.uppercased()
        }
    }

    private static func unique(_ names: [String]) -> [String] {
        var seen = Set<String>()
        return names.filter { seen.insert($0).inserted }
    }
}
