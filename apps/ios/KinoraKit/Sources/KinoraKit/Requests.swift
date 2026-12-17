import Foundation

// Felfedezés and requests: a film or series from TMDB the server does not have yet can be asked for;
// once an admin approves it (or the server does it on its own), the server downloads it into a library.
// Only when /api/me says `can_request` (the acquisition module is on and this is not a kids profile).

/// A title on a discover list or in the discover search (GET /api/discover, /api/discover/search).
public struct DiscoverItem: Codable, Sendable, Identifiable, Hashable {
    /// The TMDB id.
    public var id: Int
    public var title: String
    public var year: Int?
    public var overview: String?
    /// Full image URL (image.tmdb.org).
    public var poster: String?
    public var rating: Double?
    /// movie | series
    public var kind: String?
    /// Already in a library: open this item.
    public var itemId: Int?
    /// State of the newest request for it.
    public var request: String?
    public var followed: Bool?
    /// The profile has seen it (kept by TMDB id, also after the file is gone).
    public var watched: Watched?
    /// On a person's page: the character played or the job done ("Neo", "Director · Screenplay").
    public var role: String?

    public init(id: Int, title: String, kind: String = "movie") {
        self.id = id; self.title = title; self.kind = kind
    }

    public var isSeries: Bool { kind == "series" }
    /// Unique across films and series (the TMDB ids of the two overlap).
    public var key: String { "\(kind ?? "movie")/\(id)" }
    /// Nothing to do with it: not in a library, not asked for, not seen ("hide what I have or have seen").
    public var isNew: Bool {
        if itemId != nil || watched != nil { return false }
        if let r = request, r != "canceled", r != "denied" { return false }
        return true
    }
}

/// A profile's watch history of one TMDB title.
public struct Watched: Codable, Sendable, Hashable {
    /// Last watched, unix seconds (0 when unknown).
    public var at: Int64?
    /// Series: distinct episodes watched.
    public var episodes: Int?
    /// Series detail: watched episodes per season ("1": 8).
    public var seasons: [String: Int]?

    public init(at: Int64? = nil, episodes: Int? = nil, seasons: [String: Int]? = nil) {
        self.at = at; self.episodes = episodes; self.seasons = seasons
    }

    public var date: Date? {
        guard let at, at > 0 else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(at))
    }

    /// Episodes watched of one season.
    public func episodes(inSeason n: Int) -> Int { seasons?[String(n)] ?? 0 }

    /// Every season (with a known episode count) watched to the end.
    public func complete(_ list: [SeasonState]) -> Bool {
        let known = list.filter { ($0.episodeCount ?? 0) > 0 }
        return !known.isEmpty && known.allSatisfy { episodes(inSeason: $0.number) >= ($0.episodeCount ?? 0) }
    }
}

/// A streaming service (TMDB, data by JustWatch).
public struct WatchProvider: Codable, Sendable, Hashable, Identifiable {
    public var id: Int
    public var name: String
    public var logo: String?
}

/// Where a title streams in the server's region.
public struct WhereToWatch: Codable, Sendable, Hashable {
    public var region: String
    public var link: String?
    public var stream: [WatchProvider]?
    public var rent: [WatchProvider]?
    public var buy: [WatchProvider]?
}

/// One request (GET /api/requests, and the request on a discover detail).
public struct AcqRequest: Codable, Sendable, Identifiable, Hashable {
    public enum Status: String, Codable, Sendable {
        case pending, approved, waiting, downloading, available, denied, failed, canceled, unknown
        public init(from decoder: Decoder) throws {
            self = Status(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    public var id: Int
    public var kind: String
    public var tmdbId: Int
    public var title: String
    public var year: Int?
    public var poster: String?
    public var userId: Int?
    public var userName: String?
    public var status: Status
    public var note: String?
    /// Series: "all", "future" or "1,2".
    public var seasons: String?
    public var libraryName: String?
    public var createdAt: Int?
    /// The running download, 0…1.
    public var progress: Double?

    public init(id: Int, kind: String = "movie", tmdbId: Int, title: String, status: Status) {
        self.id = id; self.kind = kind; self.tmdbId = tmdbId; self.title = title; self.status = status
    }

    public var isSeries: Bool { kind == "series" }
    /// Still being worked on.
    public var isOpen: Bool { [.pending, .approved, .waiting, .downloading].contains(status) }
    /// The requester may still take it back (a running download only an admin can stop).
    public var cancellable: Bool { [.pending, .approved, .waiting].contains(status) }
    /// It ended without the film: the requester can clear it away (the server deletes it), then ask again.
    public var removable: Bool { [.failed, .denied].contains(status) }
}

extension AcqRequest.Status {
    public var label: String {
        switch self {
        case .pending: L("Jóváhagyásra vár")
        case .approved: L("Jóváhagyva, keresés…")
        case .waiting: L("Várakozik")
        case .downloading: L("Letöltés alatt")
        case .available: L("Megérkezett")
        case .denied: L("Elutasítva")
        case .failed: L("Sikertelen")
        case .canceled: L("Visszavonva")
        case .unknown: L("Ismeretlen")
        }
    }

    /// A list state string ("pending"…) as a status; nil when empty.
    public init?(state: String?) {
        guard let state, !state.isEmpty else { return nil }
        self = AcqRequest.Status(rawValue: state) ?? .unknown
    }
}

/// "all", "future" or "1,2" in words.
public func seasonsLabel(_ s: String?) -> String {
    switch s ?? "" {
    case "", "all": return L("Minden évad")
    case "future": return L("Csak az új részek")
    case let list:
        let nums = list.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        return nums.map { L("{0}. évad", $0) }.joined(separator: ", ")
    }
}

/// GET /api/discover/movies/{tmdb id}
public struct DiscoverMovie: Codable, Sendable {
    public var id: Int
    public var title: String
    public var originalTitle: String?
    public var year: Int?
    public var overview: String?
    public var poster: String?
    public var backdrop: String?
    public var rating: Double?
    public var runtime: Int?
    public var genres: [String]?
    public var watch: WhereToWatch?
    public var itemId: Int?
    /// The open request, or the newest closed one.
    public var request: AcqRequest?
    public var watched: Watched?
}

/// One season of a series on TMDB, with what the library has of it.
public struct SeasonState: Codable, Sendable, Hashable, Identifiable {
    public var number: Int
    public var name: String?
    public var episodeCount: Int?
    public var airDate: String?
    /// Episodes already in the library.
    public var have: Int?
    public var id: Int { number }
}

/// GET /api/discover/series/{tmdb id}
public struct DiscoverSeries: Codable, Sendable {
    public var id: Int
    public var title: String
    public var originalTitle: String?
    public var year: Int?
    public var overview: String?
    public var poster: String?
    public var backdrop: String?
    public var ended: Bool?
    public var genres: [String]?
    public var watch: WhereToWatch?
    public var itemId: Int?
    public var request: AcqRequest?
    public var followed: Bool?
    public var seasons: [SeasonState]?
    public var watched: Watched?
}

/// GET /api/discover/libraries: where a request can go.
public struct RequestLibraries: Codable, Sendable {
    public struct Lib: Codable, Sendable, Hashable, Identifiable {
        public var id: Int
        public var name: String
    }
    public var movies: [Lib]
    public var shows: [Lib]
}

/// The TMDB lists the discover page shows.
public enum DiscoverList: String, CaseIterable, Sendable {
    case trending, upcoming, popular, top
    case tvTrending = "tv_trending", tvAiring = "tv_airing", tvPopular = "tv_popular"

    public static let movies: [DiscoverList] = [.trending, .upcoming, .popular, .top]
    public static let series: [DiscoverList] = [.tvTrending, .tvAiring, .tvPopular]

    public var title: String {
        switch self {
        case .trending: L("Felkapott a héten")
        case .upcoming: L("Hamarosan a mozikban")
        case .popular: L("Népszerű")
        case .top: L("Minden idők legjobbjai")
        case .tvTrending: L("Felkapott sorozatok")
        case .tvAiring: L("Most futó sorozatok")
        case .tvPopular: L("Népszerű sorozatok")
        }
    }
}

/// A TMDB genre (GET /api/discover/options).
public struct DiscoverGenre: Codable, Sendable, Hashable, Identifiable {
    public var id: Int
    public var name: String
}

/// GET /api/discover/options: the region's streaming services and the genres.
public struct DiscoverOptions: Codable, Sendable {
    public var region: String?
    public var providers: [WatchProvider]?
    public var movieGenres: [DiscoverGenre]?
    public var seriesGenres: [DiscoverGenre]?

    public func genres(series: Bool) -> [DiscoverGenre] { (series ? seriesGenres : movieGenres) ?? [] }

    /// The services the Felfedezés offers, in this order, as the region's list names them
    /// (the ad tiers and the channels sold through them left out) — the web client picks the same.
    /// The first four get a shelf.
    public var bigProviders: [WatchProvider] {
        let list = providers ?? []
        return BigProvider.allCases.compactMap { b in list.first { b.matches($0) } }
    }
}

/// The streaming services the Felfedezés offers.
public enum BigProvider: CaseIterable, Sendable {
    case netflix, hboMax, disney, prime, appleTV, skyShowtime, rtl

    /// Apple TV+ goes by its id too: TMDB's plain "Apple TV" (id 2) is the store.
    public func matches(_ p: WatchProvider) -> Bool {
        if self == .appleTV && p.id == 350 { return true }
        let n = p.name.lowercased().trimmingCharacters(in: .whitespaces)
        switch self {
        case .netflix: return n == "netflix"
        case .hboMax: return n == "max" || n == "hbo max"
        case .disney: return n == "disney plus" || n == "disney+" || n == "disneyplus"
        case .prime: return n == "amazon prime video" || n == "prime video"
        case .appleTV: return n == "apple tv+" || n == "apple tv plus"
        case .skyShowtime: return n == "skyshowtime" || n == "sky showtime"
        case .rtl: return n == "rtl+" || n == "rtl plus"
        }
    }

    public var label: String {
        switch self {
        case .netflix: "Netflix"
        case .hboMax: "HBO Max"
        case .disney: "Disney+"
        case .prime: "Prime Video"
        case .appleTV: "Apple TV+"
        case .skyShowtime: "SkyShowtime"
        case .rtl: "RTL+"
        }
    }

    /// The short name for a service of the list.
    public static func label(for p: WatchProvider) -> String { allCases.first { $0.matches(p) }?.label ?? p.name }
}

/// The Felfedezés filters (GET /api/discover/browse), the same as on the web page.
public struct DiscoverFilter: Hashable, Sendable {
    public enum Sort: String, CaseIterable, Sendable {
        case popular = "", new, old, top, votes, title, revenue
        /// The orders a kind offers (series have no box office).
        public static func all(series: Bool) -> [Sort] { series ? allCases.filter { $0 != .revenue } : allCases }
    }

    /// Length presets: films by running time, series by episode length (minutes, 0 open).
    public enum Runtime: String, CaseIterable, Sendable {
        case short = "s", medium = "m", long = "l", veryLong = "xl"
        public static func all(series: Bool) -> [Runtime] { series ? [.short, .medium, .long] : allCases }
        public func range(series: Bool) -> (min: Int, max: Int) {
            switch (self, series) {
            case (.short, true): (0, 30)
            case (.medium, true): (30, 60)
            case (.long, true), (.veryLong, true): (60, 0)
            case (.short, false): (0, 90)
            case (.medium, false): (90, 120)
            case (.long, false): (120, 150)
            case (.veryLong, false): (150, 0)
            }
        }
    }

    /// A series' state: still running, ended, canceled, or coming (planned or in production).
    public enum Status: String, CaseIterable, Sendable {
        case running = "0", ended = "3", canceled = "4", coming = "1,2"
    }

    /// A keyword, studio or network the listing is narrowed by (the name only for the chip).
    public enum TagKind: String, Sendable { case keyword, noKeyword, studio, network }
    public struct Tag: Hashable, Sendable {
        public var kind: TagKind
        public var id: Int
        public var name: String
        public init(kind: TagKind, id: Int, name: String) { self.kind = kind; self.id = id; self.name = name }
        // the name is a label, not part of what the filter asks for
        public static func == (a: Tag, b: Tag) -> Bool { a.kind == b.kind && a.id == b.id }
        public func hash(into h: inout Hasher) { h.combine(kind); h.combine(id) }
    }
    /// The vote counts the "how well known" filter offers.
    public static let voteSteps = [100, 1000, 10000]

    /// When a title came out; the ranges follow the current year.
    public enum Years: Hashable, Sendable {
        case any, thisYear, recent, decade(Int), older

        public static let all: [Years] = [.any, .thisYear, .recent] + [2020, 2010, 2000, 1990, 1980].map { .decade($0) } + [.older]

        /// First and last year; 0 is open.
        public func range(year y: Int) -> (from: Int, to: Int) {
            switch self {
            case .any: (0, 0)
            case .thisYear: (y, y)
            case .recent: (y - 2, 0)
            case .decade(let d): (d, d + 9)
            case .older: (0, 1979)
            }
        }
    }

    /// The original languages and countries the filters offer (ISO 639-1 and 3166-1).
    public static let languages = ["hu", "en", "fr", "de", "es", "it", "da", "sv", "ko", "ja"]
    public static let countries = ["HU", "US", "GB", "FR", "DE", "ES", "IT", "DK", "SE", "NO", "PL", "TR", "IN", "KR", "JP", "CN", "CA", "AU", "BR", "MX"]
    public static let ratings = [6, 7, 8]

    public var providers: Set<Int> = []
    public var genre: Int?
    public var sort = Sort.popular
    public var years = Years.any
    /// TMDB score at least this.
    public var minRating: Int?
    /// Original language.
    public var language: String?
    /// Country of origin: "HU" keeps only Hungarian titles, "!HU" leaves them out.
    public var country: String?
    public var runtime: Runtime?
    /// At least this many TMDB votes.
    public var minVotes: Int?
    /// Series only.
    public var status: Status?
    /// Keywords (with or without), studios and networks, in the order they were added.
    public var tags: [Tag] = []

    public init(providers: Set<Int> = []) { self.providers = providers }
    public init(tag: Tag) { tags = [tag] }

    /// Adds a keyword, studio or network; a keyword is either wanted or left out, never both.
    public mutating func add(_ t: Tag) {
        tags.removeAll { $0.id == t.id && ($0.kind == t.kind || ([TagKind.keyword, .noKeyword].contains($0.kind) && [TagKind.keyword, .noKeyword].contains(t.kind))) }
        tags.append(t)
    }

    /// Switching between films and series drops what only one of them has.
    public mutating func fit(series: Bool) {
        genre = nil
        if !series { status = nil; tags.removeAll { $0.kind == .network } }
        if series && sort == .revenue { sort = .popular }
        if let r = runtime, !Runtime.all(series: series).contains(r) { runtime = nil }
    }

    /// How many filters are set (the sort counts, as on the web).
    public var count: Int {
        providers.count + tags.count + [genre != nil, sort != .popular, years != .any, minRating != nil, language != nil, country != nil,
                                        runtime != nil, minVotes != nil, status != nil].filter { $0 }.count
    }
    public var isEmpty: Bool { count == 0 }

    /// The query of /api/discover/browse.
    public func query(series: Bool, page: Int, year: Int = Calendar.current.component(.year, from: .now)) -> String {
        var q = ["kind=\(series ? "series" : "movie")"]
        if !providers.isEmpty { q.append("providers=" + providers.sorted().map(String.init).joined(separator: ",")) }
        if sort != .popular { q.append("sort=\(sort.rawValue)") }
        if let genre { q.append("genres=\(genre)") }
        let r = years.range(year: year)
        if r.from > 0 { q.append("from=\(r.from)") }
        if r.to > 0 { q.append("to=\(r.to)") }
        if let minRating { q.append("rating=\(minRating)") }
        if let language { q.append("lang=\(language)") }
        if let country { q.append("country=\(country.addingPercentEncoding(withAllowedCharacters: .urlQueryValueAllowed) ?? country)") }
        if let runtime {
            let r = runtime.range(series: series)
            if r.min > 0 { q.append("runtime_min=\(r.min)") }
            if r.max > 0 { q.append("runtime_max=\(r.max)") }
        }
        if let minVotes { q.append("votes=\(minVotes)") }
        if series, let status { q.append("status=\(status.rawValue)") }
        for (kind, key) in [(TagKind.keyword, "keywords"), (.noKeyword, "nokeywords"), (.studio, "studios"), (.network, "networks")] {
            if kind == .network && !series { continue }
            let ids = tags.filter { $0.kind == kind }.map { String($0.id) }
            if !ids.isEmpty { q.append("\(key)=" + ids.joined(separator: ",")) }
        }
        q.append("page=\(max(page, 1))")
        return q.joined(separator: "&")
    }
}

/// One page of GET /api/discover/browse.
public struct DiscoverPage: Codable, Sendable {
    public var results: [DiscoverItem]
    public var page: Int?
    public var totalPages: Int?
    public var total: Int?
}

private struct RequestBody: Encodable, Sendable {
    var kind: String
    var tmdbId: Int
    var seasons: String?
    var libraryId: Int?
}

extension KinoraClient {
    private func q(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlQueryValueAllowed) ?? s }

    public func discover(_ list: DiscoverList) async throws -> [DiscoverItem] {
        try await get("/api/discover?list=\(list.rawValue)")
    }

    /// `series` false: films.
    public func discoverSearch(_ query: String, series: Bool) async throws -> [DiscoverItem] {
        try await get("/api/discover/search?kind=\(series ? "series" : "movie")&q=\(q(query))")
    }

    public func discoverMovie(_ tmdbId: Int) async throws -> DiscoverMovie {
        try await get("/api/discover/movies/\(tmdbId)")
    }

    public func discoverSeries(_ tmdbId: Int) async throws -> DiscoverSeries {
        try await get("/api/discover/series/\(tmdbId)")
    }

    public func requestLibraries() async throws -> RequestLibraries {
        try await get("/api/discover/libraries")
    }

    /// `library` nil: the server's default (only when there is a single library).
    public func requestMovie(_ tmdbId: Int, library: Int?) async throws -> AcqRequest {
        try await post("/api/requests", RequestBody(kind: "movie", tmdbId: tmdbId, libraryId: library))
    }

    /// `seasons`: "all", "future" or "1,2".
    public func requestSeries(_ tmdbId: Int, seasons: String, library: Int?) async throws -> AcqRequest {
        try await post("/api/requests", RequestBody(kind: "series", tmdbId: tmdbId, seasons: seasons, libraryId: library))
    }

    public func myRequests() async throws -> [AcqRequest] { try await get("/api/requests") }

    /// Withdraws an open request, or deletes one that failed or was denied.
    public func cancelRequest(_ id: Int) async throws { try await delete("/api/requests/\(id)") }

    /// The streaming services and genres of the server's region (GET /api/discover/options).
    public func discoverOptions() async throws -> DiscoverOptions { try await get("/api/discover/options") }

    /// What a streaming service has, most popular first (GET /api/discover/browse).
    public func discoverBrowse(provider: Int, series: Bool) async throws -> DiscoverPage {
        try await discoverBrowse(DiscoverFilter(providers: [provider]), series: series, page: 1)
    }

    /// One page of TMDB titles that match the filters.
    public func discoverBrowse(_ filter: DiscoverFilter, series: Bool, page: Int) async throws -> DiscoverPage {
        try await get("/api/discover/browse?" + filter.query(series: series, page: page))
    }

    /// An admin decides a request (from the buttons of its notification); a denial may say why.
    public func approveRequest(_ id: Int) async throws {
        try await post("/api/admin/acquire/requests/\(id)/approve")
    }

    public func denyRequest(_ id: Int, note: String? = nil) async throws {
        try await post("/api/admin/acquire/requests/\(id)/deny", DenyBody(note: note ?? ""))
    }

    /// Fulfilled requests the user was not told about yet; asking marks them told.
    public func unseenRequests() async throws -> [AcqRequest] { try await get("/api/requests/unseen") }
}

private struct DenyBody: Encodable, Sendable { var note: String }
