import Foundation

/// How subtitles are drawn over the video.
public struct SubtitleStyle: Codable, Sendable, Equatable {
    public enum Size: String, Codable, Sendable, CaseIterable { case small, medium, large, huge }
    public enum Background: String, Codable, Sendable, CaseIterable { case none, shadow, box }
    public enum Color: String, Codable, Sendable, CaseIterable { case white, yellow }

    public var size: Size
    public var background: Background
    public var color: Color

    public init(size: Size = .medium, background: Background = .box, color: Color = .white) {
        self.size = size; self.background = background; self.color = color
    }

    public var points: Double {
        switch size { case .small: 16; case .medium: 20; case .large: 26; case .huge: 32 }
    }

    public static func label(_ s: Size) -> String {
        switch s { case .small: L("Kicsi"); case .medium: L("Közepes"); case .large: L("Nagy"); case .huge: L("Nagyon nagy") }
    }
    public static func label(_ b: Background) -> String {
        switch b { case .none: L("Nincs"); case .shadow: L("Árnyék"); case .box: L("Sötét doboz") }
    }
    public static func label(_ c: Color) -> String {
        switch c { case .white: L("Fehér"); case .yellow: L("Sárga") }
    }
}

/// The profile's subtitle look on the server (`sub_size`, `sub_back`) against the app's own options.
/// Colour and the "no background" choice exist only in the app; an older server has no such fields.
public extension SubtitleStyle {
    static func serverValue(_ s: Size) -> String {
        switch s { case .small: "small"; case .medium: "normal"; case .large: "large"; case .huge: "xlarge" }
    }
    static func size(fromServer v: String?) -> Size? {
        switch v { case "small": .small; case "normal": .medium; case "large": .large; case "xlarge": .huge; default: nil }
    }
    /// nil for `.none`: the server has no such option.
    static func serverValue(_ b: Background) -> String? {
        switch b { case .shadow: "shadow"; case .box: "box"; case .none: nil }
    }
    static func background(fromServer v: String?) -> Background? {
        switch v { case "shadow": .shadow; case "box": .box; default: nil }
    }

    /// What is drawn: the profile's size and background when the server has them, this device's colour always,
    /// and a device-only "no background" stays. Without the server fields the device setting is used as it is.
    func following(_ profile: Profile?) -> SubtitleStyle {
        var s = self
        if let v = SubtitleStyle.size(fromServer: profile?.subSize) { s.size = v }
        if background != .none, let b = SubtitleStyle.background(fromServer: profile?.subBack) { s.background = b }
        return s
    }

    /// First time a profile of a newer server is seen: its values are still the defaults, while this device had
    /// something else picked, so those choices move to the profile instead of being lost. nil: nothing to move.
    func adoption(by profile: Profile?) -> ProfileUpdate? {
        guard let profile, let ps = profile.subSize, let pb = profile.subBack,
              ps == "normal", pb == "box" else { return nil }
        let size = SubtitleStyle.serverValue(size), back = SubtitleStyle.serverValue(background)
        guard size != "normal" || (back != nil && back != "box") else { return nil }
        return ProfileUpdate(subSize: size != "normal" ? size : nil, subBack: back != "box" ? back : nil)
    }
}

/// "Still watching?": after `threshold` episodes that started by themselves the player asks. Same rules as the
/// web client: any touch or key press, or opening an episode by hand, starts the count again.
public struct StillWatching: Sendable, Equatable {
    public static let threshold = 3
    public private(set) var count = 0
    private var expected: Int?

    public init() {}

    /// An item is opened: when it is not the one the player moved on to by itself, the user chose it.
    public mutating func opened(_ id: Int) {
        if expected != id { count = 0 }
        expected = nil
    }
    /// The viewer did something.
    public mutating func interacted() { count = 0 }
    /// The next episode starts on its own.
    public mutating func advanced(to id: Int) { count += 1; expected = id }
    public var shouldAsk: Bool { count >= Self.threshold }
}

/// The audio and subtitle language last picked for a series, so the next episode starts the same way.
public struct LanguageChoice: Codable, Sendable, Equatable {
    /// Audio language code; nil keeps the server's choice.
    public var audio: String?
    /// Subtitle language code; "" means subtitles off, nil keeps the profile default.
    public var subtitle: String?
    public var subtitleForced: Bool?

    public init(audio: String? = nil, subtitle: String? = nil, subtitleForced: Bool? = nil) {
        self.audio = audio; self.subtitle = subtitle; self.subtitleForced = subtitleForced
    }

    /// The audio track in the remembered language, if the file has one.
    public func audioTrack(in tracks: [MediaStream]) -> MediaStream? {
        guard let audio, !audio.isEmpty else { return nil }
        return tracks.first { $0.lang.map { languageMatches($0, audio) } ?? false }
    }

    /// `.some(nil)` is "off", nil means no remembered choice applies to this file.
    public func subtitleTrack(in tracks: [SubtitleTrack]) -> SubtitleTrack?? {
        guard let subtitle else { return nil }
        if subtitle.isEmpty { return .some(nil) }
        let same = tracks.filter { $0.lang.map { languageMatches($0, subtitle) } ?? false }
        guard !same.isEmpty else { return nil }
        let pick = same.first { ($0.forced ?? false) == (subtitleForced ?? false) } ?? same.first
        return .some(pick)
    }
}

public enum PlaybackSpeeds {
    public static let all: [Float] = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

    public static func label(_ r: Float) -> String {
        let s = r == r.rounded() ? String(format: "%.0f", r) : String(format: "%g", r)
        return s.replacingOccurrences(of: ".", with: Language.shared.decimalSeparator) + "×"
    }
}

public extension Array where Element == Chapter {
    /// The chapter playing at `t`.
    func current(at t: Double) -> Chapter? { last { $0.start <= t + 0.5 } }
}
