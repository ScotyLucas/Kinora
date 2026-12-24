import Foundation

// The Napló's second half: stars, viewings added by hand, goals of several kinds, challenges, the titles
// left unfinished, and what the screen works out from the viewings (people, countries, the hour map, records).

/// A goal of the profile beyond the yearly film goal: films, hours, episodes or films of a genre, in a year or a month.
public struct JournalTarget: Codable, Sendable, Hashable, Identifiable {
    public var id: Int64
    /// "year" or "month".
    public var period: String
    /// "films", "hours", "episodes" or "genre".
    public var metric: String
    public var genre: String
    public var target: Int

    public init(id: Int64 = 0, period: String, metric: String, genre: String = "", target: Int) {
        self.id = id
        self.period = period
        self.metric = metric
        self.genre = genre
        self.target = target
    }

    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(Int64.self, forKey: .id) ?? 0
        period = try c.decodeIfPresent(String.self, forKey: .period) ?? "year"
        metric = try c.decodeIfPresent(String.self, forKey: .metric) ?? "films"
        genre = try c.decodeIfPresent(String.self, forKey: .genre) ?? ""
        target = try c.decodeIfPresent(Int.self, forKey: .target) ?? 1
    }

    /// The goal's current span: this month or this year.
    public func span(now: Date = Date(), calendar: Calendar = .current) -> (from: Date, to: Date) {
        let c = calendar.dateComponents([.year, .month], from: now)
        if period == "month" {
            let a = calendar.date(from: DateComponents(year: c.year, month: c.month, day: 1))!
            return (a, calendar.date(byAdding: .month, value: 1, to: a)!)
        }
        let a = calendar.date(from: DateComponents(year: c.year, month: 1, day: 1))!
        return (a, calendar.date(byAdding: .year, value: 1, to: a)!)
    }

    /// How far the profile has got in the current span, from its viewings.
    public func value(_ events: [JournalEvent], now: Date = Date(), calendar: Calendar = .current) -> Int {
        let (a, b) = span(now: now, calendar: calendar)
        let list = events.filter { $0.date >= a && $0.date < b }
        switch metric {
        case "hours": return list.reduce(0) { $0 + $1.runtimeSec } / 3600
        case "episodes": return list.filter(\.isEpisode).count
        case "genre":
            let g = genre.lowercased()
            return list.filter { !$0.isEpisode && $0.genres.contains { $0.lowercased() == g } }.count
        default: return list.filter { !$0.isEpisode }.count
        }
    }

    /// What should be done by `now` to keep the pace (rounded down).
    public func due(now: Date = Date(), calendar: Calendar = .current) -> Int {
        let (a, b) = span(now: now, calendar: calendar)
        return Int(Double(target) * now.timeIntervalSince(a) / b.timeIntervalSince(a))
    }
}

/// A tick-off list: every film of a director or an actor, a film series, or the profile's own list.
public struct JournalChallenge: Codable, Sendable, Hashable, Identifiable {
    public struct Title: Codable, Sendable, Hashable, Identifiable {
        public var kind: String
        public var tmdbId: Int64
        public var title: String
        public var year: Int?
        public var poster: String?
        public var watched: Bool
        /// The library item, when the title is in it.
        public var itemId: Int?
        public var id: String { "\(kind)-\(tmdbId)" }

        public init(kind: String = "movie", tmdbId: Int64, title: String, year: Int? = nil, poster: String? = nil, watched: Bool = false, itemId: Int? = nil) {
            self.kind = kind
            self.tmdbId = tmdbId
            self.title = title
            self.year = year
            self.poster = poster
            self.watched = watched
            self.itemId = itemId
        }

        public init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "movie"
            tmdbId = try c.decode(Int64.self, forKey: .tmdbId)
            title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
            year = try c.decodeIfPresent(Int.self, forKey: .year)
            poster = try c.decodeIfPresent(String.self, forKey: .poster)
            watched = try c.decodeIfPresent(Bool.self, forKey: .watched) ?? false
            itemId = try c.decodeIfPresent(Int.self, forKey: .itemId)
        }
    }

    public var id: Int64
    public var title: String
    public var items: [Title]
    public var done: Int
    public var total: Int

    public init(id: Int64, title: String, items: [Title]) {
        self.id = id
        self.title = title
        self.items = items
        done = items.filter(\.watched).count
        total = items.count
    }

    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        items = try c.decodeIfPresent([Title].self, forKey: .items) ?? []
        done = try c.decodeIfPresent(Int.self, forKey: .done) ?? items.filter(\.watched).count
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? items.count
    }

    public var isComplete: Bool { total > 0 && done >= total }
}

/// A film or series found on TMDB (adding a viewing by hand, adding titles to a challenge).
public struct JournalFound: Codable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var title: String
    public var year: Int?
    public var poster: String?
}

/// A person found on TMDB, to build a challenge from their films.
public struct JournalPerson: Codable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var name: String
    /// "Directing", "Acting", …
    public var department: String?
    public var photo: String?
    public var knownFor: String?
}

/// A film series (TMDB collection).
public struct JournalCollection: Codable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var name: String
    public var poster: String?
}

/// What a new challenge is filled from.
public enum JournalChallengeSource: Sendable, Hashable {
    case director(Int64), actor(Int64), collection(Int64), own
}

struct JournalChallengeBody: Encodable, Sendable {
    var title: String
    var items: [JournalChallengeItemBody]
    var personId: Int64?
    var role: String?
    var collectionId: Int64?
}

struct JournalChallengeItemBody: Encodable, Sendable {
    var kind: String
    var tmdbId: Int64
    var title: String
    var year: Int?
    var poster: String?
}

struct JournalIDResponse: Decodable, Sendable { var id: Int64 }

extension KinoraClient {
    /// Stars for a viewing's title, 0…5 (0 clears them); the same stars as on the title's page.
    public func setJournalRating(event: Int64, rating: Int) async throws {
        let _: Empty = try await put("/api/journal/events/\(event)/rating", ["rating": rating])
    }

    /// A film seen outside Kinora, found on TMDB; returns the viewing's id.
    @discardableResult
    public func addJournalViewing(tmdbId: Int64, at: Date, rating: Int) async throws -> Int64 {
        struct Body: Encodable, Sendable { var tmdbId: Int64; var at: Int64; var rating: Int }
        let r: JournalIDResponse = try await post("/api/journal/events", Body(tmdbId: tmdbId, at: Int64(at.timeIntervalSince1970), rating: rating))
        return r.id
    }

    /// Deletes a viewing added by hand (the server refuses the others).
    public func deleteJournalViewing(_ id: Int64) async throws {
        try await delete("/api/journal/events/\(id)")
    }

    private func journalSearchPath(_ q: String, _ type: String) -> String {
        "/api/journal/search?type=\(type)&q=" + (q.addingPercentEncoding(withAllowedCharacters: .urlQueryValueAllowed) ?? q)
    }

    public func journalSearchFilms(_ q: String) async throws -> [JournalFound] {
        try await get(journalSearchPath(q, "movie"))
    }

    public func journalSearchPeople(_ q: String) async throws -> [JournalPerson] {
        try await get(journalSearchPath(q, "person"))
    }

    public func journalSearchCollections(_ q: String) async throws -> [JournalCollection] {
        try await get(journalSearchPath(q, "collection"))
    }

    /// Titles started, stopped before a fifth of the runtime and not touched for two weeks.
    public func journalAbandoned() async throws -> [Item] {
        try await get("/api/journal/abandoned")
    }

    /// Puts a title (an episode: its series) away from the unfinished list.
    public func hideAbandoned(_ itemId: Int) async throws {
        try await post("/api/journal/abandoned/\(itemId)/hide")
    }

    public func journalTargets() async throws -> [JournalTarget] {
        try await get("/api/journal/goals")
    }

    @discardableResult
    public func addJournalTarget(_ t: JournalTarget) async throws -> JournalTarget {
        struct Body: Encodable, Sendable { var period: String; var metric: String; var genre: String; var target: Int }
        return try await post("/api/journal/goals", Body(period: t.period, metric: t.metric, genre: t.genre, target: t.target))
    }

    public func deleteJournalTarget(_ id: Int64) async throws {
        try await delete("/api/journal/goals/\(id)")
    }

    public func journalChallenges() async throws -> [JournalChallenge] {
        try await get("/api/journal/challenges")
    }

    /// A new challenge; an empty title takes the person's or the series' name. Returns its id.
    @discardableResult
    public func addJournalChallenge(title: String, from source: JournalChallengeSource) async throws -> Int64 {
        var b = JournalChallengeBody(title: title, items: [])
        switch source {
        case .director(let id): b.personId = id; b.role = "directing"
        case .actor(let id): b.personId = id; b.role = "acting"
        case .collection(let id): b.collectionId = id
        case .own: break
        }
        let r: JournalIDResponse = try await post("/api/journal/challenges", b)
        return r.id
    }

    public func addJournalChallengeTitles(_ challenge: Int64, _ titles: [JournalFound]) async throws {
        let items = titles.map { JournalChallengeItemBody(kind: "movie", tmdbId: $0.id, title: $0.title, year: $0.year, poster: $0.poster) }
        try await post("/api/journal/challenges/\(challenge)/items", JournalChallengeBody(title: "", items: items))
    }

    public func renameJournalChallenge(_ id: Int64, title: String) async throws {
        let _: Empty = try await patch("/api/journal/challenges/\(id)", ["title": title])
    }

    public func deleteJournalChallenge(_ id: Int64) async throws {
        try await delete("/api/journal/challenges/\(id)")
    }

    public func removeJournalChallengeTitle(_ challenge: Int64, _ t: JournalChallenge.Title) async throws {
        try await delete("/api/journal/challenges/\(challenge)/items/\(t.kind)/\(t.tmdbId)")
    }
}
