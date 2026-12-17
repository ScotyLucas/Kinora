import Foundation

// Felfedezés, going deeper: a title's people, studios, keywords, collection and what to watch after it;
// a person's filmography; a film collection; and a library film's collection on its own page.

/// A person on a title: a role played or a job done ("Director", "Creator", …).
public struct Credit: Codable, Sendable, Identifiable, Hashable {
    public var id: Int
    public var name: String
    public var role: String?
    public var photo: String?
}

/// A TMDB keyword, studio or network.
public struct DiscoverTag: Codable, Sendable, Identifiable, Hashable {
    public var id: Int
    public var name: String
    public var logo: String?
}

public struct CollectionRef: Codable, Sendable, Hashable {
    public var id: Int
    public var name: String
    public var poster: String?
    public var backdrop: String?
}

/// The lower half of a title's Felfedezés page (GET /api/discover/{movies|series}/{id}/extras).
public struct DiscoverExtras: Codable, Sendable {
    public var cast: [Credit]
    public var crew: [Credit]
    public var keywords: [DiscoverTag]
    public var studios: [DiscoverTag]
    public var networks: [DiscoverTag]
    public var collection: CollectionRef?
    public var recommended: [DiscoverItem]

    public var isEmpty: Bool { cast.isEmpty && crew.isEmpty && keywords.isEmpty && studios.isEmpty && networks.isEmpty && collection == nil && recommended.isEmpty }

    /// The crew grouped by job, in the order the server sent them ("Director": [Lana, Lilly]).
    public var crewByRole: [(role: String, people: [Credit])] {
        var out: [(role: String, people: [Credit])] = []
        for c in crew {
            let r = c.role ?? ""
            if let i = out.firstIndex(where: { $0.role == r }) { out[i].people.append(c) } else { out.append((r, [c])) }
        }
        return out
    }
}

/// A person's page (GET /api/discover/person/{id}).
public struct DiscoverPerson: Codable, Sendable {
    public var id: Int
    public var name: String
    public var photo: String?
    public var bio: String?
    /// YYYY-MM-DD
    public var born: String?
    public var died: String?
    public var place: String?
    /// TMDB's department: Acting, Directing, Writing, …
    public var department: String?
    public var knownFor: [DiscoverItem]
    /// Everything, newest first (announced titles on top).
    public var credits: [DiscoverItem]

    /// Age now, or at death.
    public func age(now: Date = .now) -> Int? {
        guard let b = Self.day(born) else { return nil }
        let end = Self.day(died) ?? now
        return Calendar(identifier: .gregorian).dateComponents([.year], from: b, to: end).year
    }

    public static func day(_ s: String?) -> Date? {
        guard let s, s.count == 10 else { return nil }
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "UTC")
        return f.date(from: s)
    }
}

/// A film collection (GET /api/discover/collection/{id}).
public struct DiscoverCollection: Codable, Sendable {
    public var id: Int
    public var name: String
    public var overview: String?
    public var poster: String?
    public var backdrop: String?
    public var parts: [DiscoverItem]

    public var have: Int { parts.filter { $0.itemId != nil }.count }
    public var asked: Int { parts.filter { p in p.itemId == nil && p.request.map { $0 != "canceled" && $0 != "denied" } == true }.count }
    /// What can be asked for: not in a library, not asked for, already out.
    public func missing(year: Int = Calendar.current.component(.year, from: .now)) -> [DiscoverItem] {
        parts.filter { p in
            var q = p; q.watched = nil
            return q.isNew && (p.year ?? 0) > 0 && (p.year ?? 0) <= year
        }
    }
}

/// The TMDB collection a library film belongs to (GET /api/items/{id}/tmdb-collection); empty when none.
public struct ItemTmdbCollection: Codable, Sendable {
    public struct Part: Codable, Sendable, Identifiable, Hashable {
        public var id: Int
        public var title: String
        public var year: Int?
        public var poster: String?
        public var itemId: Int?
        public var request: String?
    }
    public var id: Int?
    public var name: String?
    public var backdrop: String?
    public var parts: [Part]?
    public var have: Int?
    public var canRequest: Bool?

    /// Worth showing: a collection of two or more.
    public var isShown: Bool { id != nil && (parts?.count ?? 0) >= 2 }
    /// Parts neither in the library nor asked for.
    public var missing: Int {
        (parts ?? []).filter { p in p.itemId == nil && !(p.request.map { $0 != "canceled" && $0 != "denied" } ?? false) }.count
    }
}

extension KinoraClient {
    private func qe(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlQueryValueAllowed) ?? s }

    public func discoverExtras(_ tmdbId: Int, series: Bool) async throws -> DiscoverExtras {
        try await get("/api/discover/\(series ? "series" : "movies")/\(tmdbId)/extras")
    }

    public func discoverPerson(_ id: Int) async throws -> DiscoverPerson { try await get("/api/discover/person/\(id)") }

    public func discoverCollection(_ id: Int) async throws -> DiscoverCollection { try await get("/api/discover/collection/\(id)") }

    /// Keywords (`studios` false) or studios by name, for the filter.
    public func discoverTags(_ query: String, studios: Bool) async throws -> [DiscoverTag] {
        try await get("/api/discover/tags?what=\(studios ? "company" : "keyword")&q=\(qe(query))")
    }

    public func itemTmdbCollection(_ itemId: Int) async throws -> ItemTmdbCollection {
        try await get("/api/items/\(itemId)/tmdb-collection")
    }
}
