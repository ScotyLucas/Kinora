import Foundation

// The Napló's statistics, each figure with the viewings behind it, so that every name, bar and record can open
// the titles it was counted from. Worked out on the device from the period's viewings, like the web client does.

extension JournalEvent {
    /// The film, or the series of an episode: viewings with the same key are the same title.
    public var titleKey: String {
        if isEpisode {
            if let imageId { return "s\(imageId)" }
            return tmdbId > 0 ? "s\(tmdbId)" : "s\(showTitle)"
        }
        return tmdbId > 0 ? "t\(tmdbId)" : "\(title)|\(year ?? 0)"
    }
}

/// A film or series with its viewings.
public struct JournalTitle: Sendable, Hashable, Identifiable {
    public var id: String
    public var isSeries: Bool
    public var name: String
    /// The viewing that stands for the title: the latest one that has a picture.
    public var event: JournalEvent
    /// Latest first.
    public var events: [JournalEvent]
    public var seconds: Int
    public var last: Int64 { events.first?.at ?? 0 }

    /// The titles of some viewings, the one watched last first.
    public static func group(_ events: [JournalEvent]) -> [JournalTitle] {
        var order: [String] = [], by: [String: [JournalEvent]] = [:]
        for e in events {
            if by[e.titleKey] == nil { order.append(e.titleKey) }
            by[e.titleKey, default: []].append(e)
        }
        return order.map { key in
            let evs = by[key]!.sorted { $0.at > $1.at }
            let face = evs.first { $0.imageId != nil } ?? evs.first { $0.poster != nil } ?? evs[0]
            return JournalTitle(id: key, isSeries: evs[0].isEpisode, name: evs[0].showTitle, event: face, events: evs,
                                seconds: evs.reduce(0) { $0 + $1.runtimeSec })
        }
        .sorted { $0.last != $1.last ? $0.last > $1.last : $0.name < $1.name }
    }
}

/// One line of a statistic: a name and the viewings it stands for.
public struct JournalRow: Sendable, Hashable, Identifiable {
    /// The raw value: a person or genre, a country code, the first year of a decade, a title's key or the stars.
    public var id: String
    public var name: String
    public var events: [JournalEvent]
    public var films: Int
    public var series: Int
    public var seconds: Int
    public var titles: Int { films + series }

    public init(id: String, name: String, events: [JournalEvent]) {
        self.id = id
        self.name = name
        self.events = events
        films = Set(events.lazy.filter { !$0.isEpisode }.map(\.titleKey)).count
        series = Set(events.lazy.filter(\.isEpisode).map(\.titleKey)).count
        seconds = events.reduce(0) { $0 + $1.runtimeSec }
    }

    /// A row per value of `keys`, the one with the most titles first, then the one watched longest.
    static func rows(_ events: [JournalEvent], by keys: (JournalEvent) -> [String]) -> [JournalRow] {
        var by: [String: [JournalEvent]] = [:]
        for e in events { for k in Set(keys(e)) where !k.isEmpty { by[k, default: []].append(e) } }
        return by.map { JournalRow(id: $0.key, name: $0.key, events: $0.value) }.sorted {
            if $0.titles != $1.titles { return $0.titles > $1.titles }
            return $0.seconds != $1.seconds ? $0.seconds > $1.seconds : $0.name < $1.name
        }
    }
}

/// A record of the period with the viewings that made it.
public struct JournalRecord: Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable {
        /// Most days in a row with a viewing.
        case streak
        case day, week
        /// Four or more episodes of one series on one weekend.
        case binge(String)
    }
    public var kind: Kind
    /// Days for a streak, otherwise viewings.
    public var count: Int
    /// The first and last day (a week starts on Monday, a weekend on Saturday).
    public var start: Date
    public var end: Date
    public var events: [JournalEvent]
    public var id: String { "\(kind)|\(start.timeIntervalSince1970)" }
}

/// Every statistic of a period.
public struct JournalFacets: Sendable {
    public var directors: [JournalRow]
    public var cast: [JournalRow]
    /// In the order and with the counts of `JournalSummary.genres`.
    public var genres: [JournalRow]
    /// Most episodes first.
    public var series: [JournalRow]
    /// `id` is the ISO code.
    public var countries: [JournalRow]
    /// `id` is the first year ("1990"), `name` the span ("1990–99").
    public var decades: [JournalRow]
    /// Every title, the one watched longest first.
    public var byTime: [JournalTitle]
    /// Rated films from five stars to one, only the values given. `id` is the number of stars.
    public var stars: [JournalRow]
    public var unrated: [JournalEvent]
    /// Over films, not viewings.
    public var averageRating: Double?
    /// Films with four or five stars, best first, then the one seen last.
    public var bestRated: [JournalTitle]
    /// Films watched more than once, most first.
    public var again: [JournalTitle]
    /// [weekday (Monday first)][three-hour band] viewings.
    public var grid: [[[JournalEvent]]]
    public var records: [JournalRecord]

    public init(events: [JournalEvent], summary: JournalSummary, calendar: Calendar = .current) {
        let films = events.filter { !$0.isEpisode }
        let titles = JournalTitle.group(events)
        let filmTitles = titles.filter { !$0.isSeries }

        directors = JournalRow.rows(events) { $0.directors }
        cast = JournalRow.rows(events) { $0.cast }
        countries = JournalRow.rows(events) { $0.countries }
        let byGenre = Dictionary(uniqueKeysWithValues: JournalRow.rows(events) { $0.genres }.map { ($0.id, $0) })
        genres = summary.genres.compactMap { byGenre[$0.name] }
        series = titles.filter(\.isSeries).map { JournalRow(id: $0.id, name: $0.name, events: $0.events) }
            .sorted { $0.events.count != $1.events.count ? $0.events.count > $1.events.count : $0.name < $1.name }
        decades = JournalRow.rows(events) { e in
            guard let y = e.year, y > 0 else { return [] }
            return [String(y / 10 * 10)]
        }.map { r in
            var r = r
            r.name = "\(r.id)–\(String((Int(r.id) ?? 0) + 9).suffix(2))"
            return r
        }
        byTime = titles.sorted { $0.seconds != $1.seconds ? $0.seconds > $1.seconds : $0.last > $1.last }

        // a film's stars are those of its latest rated viewing
        var given: [String: Int] = [:]
        for t in filmTitles { if let r = t.events.first(where: { $0.rating > 0 })?.rating { given[t.id] = r } }
        stars = stride(from: 5, through: 1, by: -1).compactMap { n in
            let evs = films.filter { given[$0.titleKey] == n }
            return evs.isEmpty ? nil : JournalRow(id: String(n), name: String(n), events: evs)
        }
        unrated = films.filter { given[$0.titleKey] == nil }
        averageRating = given.isEmpty ? nil : Double(given.values.reduce(0, +)) / Double(given.count)
        bestRated = filmTitles.filter { (given[$0.id] ?? 0) >= 4 }
            .sorted { given[$0.id]! != given[$1.id]! ? given[$0.id]! > given[$1.id]! : $0.last > $1.last }
        again = filmTitles.filter { $0.events.count > 1 }
            .sorted { $0.events.count != $1.events.count ? $0.events.count > $1.events.count : $0.last > $1.last }

        var g = Array(repeating: Array(repeating: [JournalEvent](), count: 8), count: 7)
        for e in events { g[Self.weekday(e.date, calendar)][calendar.component(.hour, from: e.date) / 3].append(e) }
        grid = g
        records = Self.records(events, calendar)
    }

    /// 0 = Monday.
    static func weekday(_ d: Date, _ calendar: Calendar) -> Int { (calendar.component(.weekday, from: d) + 5) % 7 }

    private static func records(_ events: [JournalEvent], _ calendar: Calendar) -> [JournalRecord] {
        let perDay = Dictionary(grouping: events) { calendar.startOfDay(for: $0.date) }
        let days = perDay.keys.sorted()
        guard !days.isEmpty else { return [] }
        func after(_ d: Date, _ n: Int) -> Date { calendar.date(byAdding: .day, value: n, to: d) ?? d }
        // the most viewings; the earliest of equals
        func most(_ m: [Date: [JournalEvent]]) -> (Date, [JournalEvent])? {
            m.max { $0.value.count != $1.value.count ? $0.value.count < $1.value.count : $0.key > $1.key }.map { ($0.key, $0.value) }
        }
        var out: [JournalRecord] = []

        var run: [Date] = [], best: [Date] = []
        for day in days {
            if let p = run.last, calendar.isDate(after(p, 1), inSameDayAs: day) { run.append(day) } else { run = [day] }
            if run.count > best.count { best = run }
        }
        out.append(JournalRecord(kind: .streak, count: best.count, start: best[0], end: best[best.count - 1], events: best.flatMap { perDay[$0] ?? [] }))
        if let (d, evs) = most(perDay) { out.append(JournalRecord(kind: .day, count: evs.count, start: d, end: d, events: evs)) }

        let weeks = Dictionary(grouping: events) { e in
            let day = calendar.startOfDay(for: e.date)
            return calendar.startOfDay(for: after(day, -weekday(day, calendar)))
        }
        if let (d, evs) = most(weeks) { out.append(JournalRecord(kind: .week, count: evs.count, start: d, end: after(d, 6), events: evs)) }

        struct Weekend: Hashable { var saturday: Date, title: String }
        let weekend = events.filter { $0.isEpisode && weekday($0.date, calendar) >= 5 }
        let binges = Dictionary(grouping: weekend) { e in
            let day = calendar.startOfDay(for: e.date)
            return Weekend(saturday: weekday(day, calendar) == 6 ? calendar.startOfDay(for: after(day, -1)) : day, title: e.titleKey)
        }
        out += binges.filter { $0.value.count >= 4 }.map { k, evs in
            JournalRecord(kind: .binge(evs[0].showTitle), count: evs.count, start: k.saturday, end: after(k.saturday, 1), events: evs)
        }
        .sorted { $0.count != $1.count ? $0.count > $1.count : $0.start > $1.start }
        return out
    }
}

/// The viewings as a diary: days, newest first, a day's run of one series folded together.
public struct JournalDay: Sendable, Hashable, Identifiable {
    public enum Entry: Sendable, Hashable, Identifiable {
        case one(JournalEvent)
        /// Three or more episodes of a series on this day, latest first.
        case run(JournalTitle)
        public var id: String {
            switch self {
            case .one(let e): "e\(e.id)|\(e.at)|\(e.title)"
            case .run(let t): "r\(t.id)"
            }
        }
    }
    public var date: Date
    public var entries: [Entry]
    public var id: Date { date }

    public static func diary(_ events: [JournalEvent], calendar: Calendar = .current) -> [JournalDay] {
        Dictionary(grouping: events) { calendar.startOfDay(for: $0.date) }.map { date, evs in
            let long = Dictionary(uniqueKeysWithValues: JournalTitle.group(evs).filter { $0.isSeries && $0.events.count >= 3 }.map { ($0.id, $0) })
            var done = Set<String>()
            let entries: [Entry] = evs.sorted { $0.at > $1.at }.compactMap { e in
                guard let t = long[e.titleKey] else { return .one(e) }
                return done.insert(t.id).inserted ? .run(t) : nil
            }
            return JournalDay(date: date, entries: entries)
        }
        .sorted { $0.date > $1.date }
    }
}

public enum JournalSearch {
    static func fold(_ s: String) -> String { s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }

    /// The viewings whose title, series, year, people or genres hold every word of `query`, whatever the accents and case.
    public static func filter(_ events: [JournalEvent], _ query: String) -> [JournalEvent] {
        let words = fold(query).split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return events }
        return events.filter { e in
            let text = fold(([e.title, e.seriesTitle ?? "", e.year.map(String.init) ?? ""] + e.directors + e.cast + e.genres).joined(separator: " "))
            return words.allSatisfy { text.contains($0) }
        }
    }
}
