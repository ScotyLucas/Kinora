import Foundation

/// GET /api/items/{id}/people – the cast and crew of a library film or series (TMDB). Empty lists when the item
/// has no TMDB id or the server has no key; an older server answers 404, which callers treat as "nothing".
public struct ItemPeople: Codable, Sendable, Equatable {
    public var cast: [Credit]
    public var crew: [Credit]

    public init(cast: [Credit] = [], crew: [Credit] = []) { self.cast = cast; self.crew = crew }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cast = (try? c.decodeIfPresent([Credit].self, forKey: .cast)) ?? []
        crew = (try? c.decodeIfPresent([Credit].self, forKey: .crew)) ?? []
    }

    public var isEmpty: Bool { cast.isEmpty && crew.isEmpty }

    /// A crew job as TMDB names it, in the app's language.
    public static func jobLabel(_ role: String) -> String {
        role.components(separatedBy: " · ").map { r -> String in
            switch r {
            case "Director": L("Rendező")
            case "Screenplay": L("Forgatókönyv")
            case "Writer": L("Író")
            case "Novel": L("Regény")
            case "Creator": L("Alkotó")
            case "Original Music Composer": L("Zene")
            case "Director of Photography": L("Operatőr")
            case "Producer", "Executive Producer": L("Producer")
            case "Editor": L("Vágó")
            default: r
            }
        }.joined(separator: " · ")
    }

    /// The crew grouped by job, in the order the server sent them.
    public var crewByRole: [(role: String, people: [Credit])] {
        var out: [(role: String, people: [Credit])] = []
        for c in crew {
            let r = c.role ?? ""
            if let i = out.firstIndex(where: { $0.role == r }) { out[i].people.append(c) } else { out.append((r, [c])) }
        }
        return out
    }
}

extension KinoraClient {
    public func itemPeople(_ id: Int) async throws -> ItemPeople { try await get("/api/items/\(id)/people") }
}
