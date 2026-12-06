import Foundation

/// How a decrypted notification is laid out on iPhone and iPad: its buttons (the category), the line
/// under the title, the body and the picture. The server sends a plain sentence; when the title is in
/// the library the extension reads it and says what it is instead.
public enum PushPresentation {
    /// A title that can be played now: an arrived request or a new episode. Lejátszás + Részletek.
    public static let playableCategory = "kinora.playable"
    public static let playAction = "kinora.play"
    public static let detailsAction = "kinora.details"
    /// A new request to an admin: Jóváhagyás + Elutasítás (with an optional reason), without opening the app.
    public static let decideCategory = "kinora.decide"
    public static let approveAction = "kinora.approve"
    public static let denyAction = "kinora.deny"

    /// The category of a message: the buttons only make sense with a title to open or a request to decide.
    public static func category(_ m: PushMessage) -> String? {
        switch m.type {
        case "request_available", "episodes": return m.item != nil ? playableCategory : nil
        case "request_new": return m.req != nil ? decideCategory : nil
        default: return nil
        }
    }

    /// Where a tap takes the user: the title, the Napló of a recap, or Kéréseim for a request whose
    /// title is not in the library (denied, failed, still on its way).
    public static func link(_ m: PushMessage) -> String? {
        if let item = m.item { return KinoraLink.item(Int(item)).url.absoluteString }
        if m.type?.hasPrefix("recap") == true {
            guard let q = m.href?.split(separator: "?", maxSplits: 1).dropFirst().first else { return nil }
            return "\(KinoraLink.scheme)://journal?\(q)"
        }
        if let t = m.type, t.hasPrefix("request_"), t != "request_new" { return "\(KinoraLink.scheme)://requests" }
        return nil
    }

    /// What the notification says once the item's details are known. nil keeps the server's text.
    public struct Content: Equatable, Sendable {
        public var subtitle: String
        public var body: String
    }

    /// The newer layout the server sends (since 1.2.2): what happened under the title, and a short
    /// text in place of the whole sentence. nil from an older server: its sentence stays.
    public static func basic(_ m: PushMessage) -> Content? {
        guard let sub = m.sub?.trimmingCharacters(in: .whitespacesAndNewlines), !sub.isEmpty else { return nil }
        let text = m.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return Content(subtitle: sub, body: text.isEmpty ? m.body : text)
    }

    /// A single new episode: its title, then the start of its overview.
    public static func episode(_ ep: Item, subtitle: String) -> Content {
        var lines = [ep.title].filter { !$0.isEmpty }
        if let o = ep.overview.map({ excerpt($0) }), !o.isEmpty { lines.append(o) }
        if lines.isEmpty { lines.append(L("Már nézheted.")) }
        return Content(subtitle: subtitle, body: lines.joined(separator: "\n"))
    }

    /// An arrived request: "Megérkezett a kért film" under the title, and a body that says what it is:
    ///   2015 · 2 ó 10 perc · Sci-fi
    ///   The first lines of the overview…
    /// `seasons` is the number of seasons of a series.
    public static func arrived(_ item: Item, seasons: Int? = nil) -> Content {
        let subtitle = item.kind == .series ? L("Megérkezett a kért sorozat") : L("Megérkezett a kért film")
        var lines = [meta(item, seasons: seasons)].filter { !$0.isEmpty }
        if let o = item.overview.map { excerpt($0) }, !o.isEmpty {
            lines.append(o)
        } else {
            lines.append(L("Már nézheted."))
        }
        return Content(subtitle: subtitle, body: lines.joined(separator: "\n"))
    }

    /// "2015 · 2 ó 10 perc · Sci-fi"; a series says its seasons in place of the length. One line on a
    /// phone's banner beside the picture, so the overview under it still shows while it is collapsed.
    public static func meta(_ item: Item, seasons: Int? = nil) -> String {
        var parts: [String] = []
        if let y = item.year { parts.append(String(y)) }
        if item.kind == .series {
            if let s = seasons, s > 0 {
                parts.append(L("{0} évad", s))
            } else if let e = item.episodeCount, e > 0 {
                parts.append(L("{0} rész", e))
            }
        } else if let r = runtime(item.runtimeSec) {
            parts.append(r)
        }
        if let g = item.genres?.first, !g.isEmpty { parts.append(g) }
        return parts.joined(separator: " · ")
    }

    /// "1 ó 32 perc", as the detail page says it.
    public static func runtime(_ seconds: Double?) -> String? {
        guard let s = seconds, s > 0 else { return nil }
        let minutes = max(1, Int((s / 60).rounded()))
        let h = minutes / 60, m = minutes % 60
        if h == 0 { return L("{0} perc", m) }
        return m == 0 ? L("{0} óra", h) : L("{0} ó {1} perc", h, m)
    }

    /// The overview cut at a sentence or word end near `limit` characters: the expanded notification
    /// shows a few lines, the rest is on the detail page.
    public static func excerpt(_ text: String, limit: Int = 160) -> String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        guard t.count > limit else { return t }
        let head = String(t.prefix(limit))
        // a whole sentence if one ends in the second half, else the last whole word
        if let dot = head.lastIndex(where: { ".!?".contains($0) }), head.distance(from: head.startIndex, to: dot) >= limit / 2 {
            return String(head[...dot])
        }
        let cut = head.lastIndex(of: " ").map { String(head[..<$0]) } ?? head
        return cut.trimmingCharacters(in: CharacterSet(charactersIn: " ,;:–-")) + "…"
    }

    /// The pictures to try for the expanded notification, best first: the wide backdrop (a poster turns
    /// into a tall strip on a phone's width; an episode's is its own still), then what the server named.
    /// The server finds a wide picture even without a backdrop of its own (a still from the video), so
    /// only a missing one (404) falls back to the poster.
    public static func imagePaths(_ m: PushMessage) -> [String] {
        guard let image = m.image else { return [] }
        if isTMDB(image) { return [image] }
        guard image.hasPrefix("/") else { return [] }
        guard let id = m.item, m.type == "request_available" || m.type == "episodes" else { return [image] }
        return ["/api/images/\(id)/backdrop", image]
    }

    /// A requested title's poster from TMDB, the one host fetched besides the user's own server.
    public static func isTMDB(_ s: String) -> Bool { s.hasPrefix("https://image.tmdb.org/") }
}
