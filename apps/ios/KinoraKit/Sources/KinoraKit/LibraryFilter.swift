import Foundation

/// What a library can be narrowed by (GET /api/facets), each with the number of its titles.
public struct LibraryFacets: Codable, Sendable, Hashable {
    /// A genre or a tag; `label` is its name in the user's language, when the server gives one.
    public struct Value: Codable, Sendable, Hashable {
        public var value: String
        public var label: String?
        public var count: Int?
        public var name: String { label?.nilIfEmpty ?? value }
    }

    /// A streaming service that carries something from the library (servers after 1.2.6).
    public struct Service: Codable, Sendable, Hashable, Identifiable {
        public var id: Int
        public var name: String
        public var logo: String?
        public var count: Int?
        public var provider: WatchProvider { WatchProvider(id: id, name: name, logo: logo) }
        public var label: String { BigProvider.label(for: provider) }
        var isBig: Bool { BigProvider.allCases.contains { $0.matches(provider) } }
    }

    public var genres: [Value]?
    public var tags: [Value]?
    public var streaming: [Service]?
    /// Whose streaming offer it is: a country code.
    public var region: String?
}

/// The filters of a library, the same as on the web page.
public struct LibraryFilter: Hashable, Sendable {
    public enum Watched: String, CaseIterable, Sendable, Identifiable {
        case all, unwatched, watched
        public var id: String { rawValue }
        public var label: String {
            switch self {
            case .all: L("Mind")
            case .unwatched: L("Nem nézett")
            case .watched: L("Megnézve")
            }
        }
    }

    /// The filters with a list to choose from, in the order they are shown.
    public enum Field: String, CaseIterable, Sendable, Identifiable {
        case streaming, genre, tag, years, runtime, rating
        public var id: String { rawValue }
        /// Any number of them at once; the others hold one choice.
        public var isMultiple: Bool { self == .streaming || self == .genre || self == .tag }
        public var label: String {
            switch self {
            case .streaming: L("Streaming")
            case .genre: L("Műfajok")
            case .tag: L("Címkék")
            case .years: L("Év")
            case .runtime: L("Hossz")
            case .rating: L("Értékelés")
            }
        }
    }

    /// One thing to choose: a row of a list, a chip.
    public enum Choice: Hashable, Sendable {
        case service(Int), genre(String), tag(String)
        case years(DiscoverFilter.Years), runtime(DiscoverFilter.Runtime?), rating(Int?)
        case favorites
    }

    public struct Option: Hashable, Sendable, Identifiable {
        public var choice: Choice
        public var label: String
        public var count: Int?
        public var logo: String?
        public var id: Choice { choice }
        /// "No matter": the choice that takes the filter away.
        public var isAny: Bool { choice == .years(.any) || choice == .runtime(nil) || choice == .rating(nil) }
    }

    /// On any of these services.
    public var services: Set<Int> = []
    /// All of these, in the order they were picked.
    public var genres: [String] = []
    public var tags: [String] = []
    public var years = DiscoverFilter.Years.any
    public var runtime: DiscoverFilter.Runtime?
    public var minRating: Int?
    public var favorites = false
    public var watched = Watched.all
    /// Part of the title.
    public var title = ""

    public init() {}

    /// How many filters are set; the watched switch and the title stand on their own, outside the count.
    public var count: Int {
        services.count + genres.count + tags.count + (years == .any ? 0 : 1) + (runtime == nil ? 0 : 1)
            + (minRating == nil ? 0 : 1) + (favorites ? 1 : 0)
    }

    private var titleText: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Shows the whole library.
    public var isEmpty: Bool { count == 0 && watched == .all && titleText.isEmpty }

    /// Takes the counted filters away; the watched switch and the title stay.
    public mutating func clear() {
        var f = LibraryFilter()
        f.watched = watched
        f.title = title
        self = f
    }

    // MARK: choosing

    public func contains(_ c: Choice) -> Bool {
        switch c {
        case .service(let id): services.contains(id)
        case .genre(let g): genres.contains(g)
        case .tag(let t): tags.contains(t)
        case .years(let y): years == y
        case .runtime(let r): runtime == r
        case .rating(let r): minRating == r
        case .favorites: favorites
        }
    }

    /// Picks it, or takes it away when it was picked.
    public mutating func toggle(_ c: Choice) {
        switch c {
        case .service(let id): if services.remove(id) == nil { services.insert(id) }
        case .genre(let g): Self.toggle(g, in: &genres)
        case .tag(let t): Self.toggle(t, in: &tags)
        case .years(let y): years = years == y ? .any : y
        case .runtime(let r): runtime = runtime == r ? nil : r
        case .rating(let r): minRating = minRating == r ? nil : r
        case .favorites: favorites.toggle()
        }
    }

    private static func toggle(_ x: String, in list: inout [String]) {
        if let i = list.firstIndex(of: x) { list.remove(at: i) } else { list.append(x) }
    }

    /// The filters this library has: no length for series, no services, genres or tags where there are none.
    public func fields(for library: Library, _ facets: LibraryFacets?) -> [Field] {
        Field.allCases.filter { f in
            switch f {
            case .runtime: library.kind != "shows"
            case .years, .rating: true
            case .streaming, .genre, .tag: !options(f, facets).isEmpty
            }
        }
    }

    /// What a filter offers. A picked value the library no longer lists stays, so that it can be taken away.
    public func options(_ field: Field, _ facets: LibraryFacets?) -> [Option] {
        switch field {
        case .streaming:
            // the same services as in Felfedezés, those that carry something from here
            let list = facets?.streaming ?? []
            return list.filter { $0.isBig || services.contains($0.id) }
                .map { Option(choice: .service($0.id), label: $0.label, count: $0.count, logo: $0.logo) }
                + services.subtracting(list.map(\.id)).sorted().map { Option(choice: .service($0), label: "#\($0)") }
        case .genre: return Self.options(facets?.genres, picked: genres) { .genre($0) }
        case .tag: return Self.options(facets?.tags, picked: tags) { .tag($0) }
        case .years: return DiscoverFilter.Years.all.map { Option(choice: .years($0), label: $0.label) }
        case .runtime:
            return [Option(choice: .runtime(nil), label: L("Bármilyen hossz"))]
                + DiscoverFilter.Runtime.all(series: false).map { Option(choice: .runtime($0), label: $0.label(series: false)) }
        case .rating:
            return [Option(choice: .rating(nil), label: L("Bármilyen értékelés"))]
                + DiscoverFilter.ratings.map { Option(choice: .rating($0), label: "★ \($0)+") }
        }
    }

    private static func options(_ list: [LibraryFacets.Value]?, picked: [String], _ choice: (String) -> Choice) -> [Option] {
        let list = list ?? []
        let known = Set(list.map(\.value))
        return list.map { Option(choice: choice($0.value), label: $0.name, count: $0.count) }
            + picked.filter { !known.contains($0) }.map { Option(choice: choice($0), label: $0) }
    }

    /// The picked options of one filter.
    public func picked(_ field: Field, _ facets: LibraryFacets?) -> [Option] {
        options(field, facets).filter { !$0.isAny && contains($0.choice) }
    }

    /// Every counted filter that is set, as chips to take away.
    public func active(_ facets: LibraryFacets?) -> [Option] {
        Field.allCases.flatMap { picked($0, facets) }
            + (favorites ? [Option(choice: .favorites, label: L("Csak kedvencek"))] : [])
    }

    /// A filter's pill: its name, the one picked value, or how many are picked.
    public func summary(_ field: Field, _ facets: LibraryFacets?) -> String {
        let p = picked(field, facets)
        if p.count == 1 { return p[0].label }
        if p.isEmpty { return field.label }
        switch field {
        case .streaming: return L("Streaming · {0}", p.count)
        case .tag: return L("Címkék · {0}", p.count)
        default: return L("Műfajok · {0}", p.count)
        }
    }

    // MARK: asking

    struct Rule: Encodable, Equatable {
        var field: String
        var op: String
        var value: String
        /// Yes-or-no fields go out as JSON booleans, the rest as text.
        var flag: Bool?

        private enum Key: String, CodingKey { case field, op, value }
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Key.self)
            try c.encode(field, forKey: .field)
            try c.encode(op, forKey: .op)
            if let flag { try c.encode(flag, forKey: .value) } else { try c.encode(value, forKey: .value) }
        }
    }

    func rules(library: Library, year: Int) -> [Rule] {
        var out = [Rule(field: "library", op: "is", value: String(library.id))]
        func add(_ field: String, _ op: String, _ value: String) { out.append(Rule(field: field, op: op, value: value)) }
        func add(_ field: String, _ flag: Bool) { out.append(Rule(field: field, op: "is", value: "", flag: flag)) }
        if !services.isEmpty { add("streaming", "is", services.sorted().map(String.init).joined(separator: ",")) } // one rule: on any of them
        for g in genres { add("genre", "is", g) }
        for t in tags { add("tag", "is", t) }
        let y = years.range(year: year)
        if y.from > 0 { add("year", "gte", String(y.from)) }
        if y.to > 0 { add("year", "lte", String(y.to)) }
        if let r = runtime?.range(series: false), library.kind != "shows" {
            add("runtime", "gte", String(max(r.min, 1))) // a film of unknown length is not a short one
            if r.max > 0 { add("runtime", "lte", String(r.max)) }
        }
        if let minRating { add("community_rating", "gte", String(minRating)) }
        if watched != .all { add("played", watched == .watched) }
        if favorites { add("favorite", true) }
        if !titleText.isEmpty { add("title", "contains", titleText) }
        return out
    }
}

/// The order of a library and its direction; kept as "added", or "added-" when turned around.
public struct LibrarySort: RawRepresentable, Hashable, Sendable {
    public var by: ItemSort
    public var reversed: Bool

    public init(_ by: ItemSort = .title, reversed: Bool = false) { self.by = by; self.reversed = reversed }

    public init?(rawValue: String) {
        let r = rawValue.hasSuffix("-")
        guard let by = ItemSort(rawValue: r ? String(rawValue.dropLast()) : rawValue) else { return nil }
        self.init(by, reversed: r)
    }

    public var rawValue: String { by.rawValue + (reversed ? "-" : "") }

    public var ascending: Bool { (by.order == "asc") != reversed }

    /// Another order starts in its natural direction; the current one again turns around.
    public mutating func choose(_ s: ItemSort) {
        self = s == by ? LibrarySort(s, reversed: !reversed) : LibrarySort(s)
    }

    /// The remembered order, where the library has it.
    public func usable(in library: Library) -> LibrarySort {
        ItemSort.all(for: library).contains(by) ? self : LibrarySort()
    }
}

/// One listing of a library: what to show and in which order.
public struct LibraryQuery: Hashable, Sendable {
    public var library: Library
    public var filter: LibraryFilter
    public var sort: LibrarySort

    public init(library: Library, filter: LibraryFilter, sort: LibrarySort) {
        self.library = library; self.filter = filter; self.sort = sort
    }

    private struct RuleSet: Encodable {
        var match = "all"
        var rules: [LibraryFilter.Rule]
        var sort: String
        var order: String
    }

    func path(offset: Int, limit: Int, year: Int = Calendar(identifier: .gregorian).component(.year, from: .now)) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let json = String(decoding: try encoder.encode(RuleSet(rules: filter.rules(library: library, year: year), sort: sort.by.rawValue,
                                                               order: sort.ascending ? "asc" : "desc")), as: UTF8.self)
        let rules = json.addingPercentEncoding(withAllowedCharacters: .urlQueryValueAllowed) ?? ""
        return "/api/items?rules=\(rules)&offset=\(offset)&limit=\(limit)"
    }
}

extension KinoraClient {
    public func facets(library: Int) async throws -> LibraryFacets { try await get("/api/facets?library=\(library)") }

    public func items(_ query: LibraryQuery, offset: Int = 0, limit: Int = 60) async throws -> ItemPage {
        try await get(try query.path(offset: offset, limit: limit))
    }
}

// MARK: - names

extension DiscoverFilter.Years {
    public var label: String {
        switch self {
        case .any: L("Bármikor")
        case .thisYear: L("Idei")
        case .recent: L("Az elmúlt 3 év")
        case .decade(let d): "\(d)–\(d + 9)"
        case .older: L("1980 előtt")
        }
    }
}

extension DiscoverFilter.Runtime {
    public func label(series: Bool) -> String {
        let x = range(series: series)
        return x.min == 0 ? L("{0} percig", x.max) : x.max == 0 ? L("{0} perc fölött", x.min) : L("{0}–{1} perc", x.min, x.max)
    }
}
