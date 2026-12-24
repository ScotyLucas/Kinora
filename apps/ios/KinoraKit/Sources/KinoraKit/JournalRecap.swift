import Foundation

/// A year or a month of the Napló told page by page: what each page shows, and which pages have something to say.
public struct JournalRecap: Sendable, Identifiable {
    public enum Page: Sendable, Hashable { case intro, totals, bookends, genre, days, marathon, titles, people, habits, decade, best, outro }

    /// Someone seen in more than one title.
    public struct Person: Sendable, Hashable {
        public var isDirector: Bool
        public var row: JournalRow
    }

    public var id: Date { start }
    public var isMonth: Bool
    /// The first day of the year or month.
    public var start: Date
    /// The period is not over yet.
    public var running: Bool
    /// The year's film goal; 0: none.
    public var goal: Int
    public var summary: JournalSummary
    /// The one watched last first.
    public var titles: [JournalTitle]
    /// Most viewings first, then the one watched last.
    public var top: [JournalTitle]
    public var first: JournalEvent?
    public var latest: JournalEvent?
    /// The viewings of each day with any, by the start of the day.
    public var days: [Date: [JournalEvent]]
    public var people: [Person]
    /// Films with four or five stars, the best first.
    public var best: [JournalTitle]
    public var oldest: JournalTitle?
    public var pages: [Page]

    /// The titles that have a picture.
    public var pictured: [JournalTitle] { titles.filter(\.hasPicture) }
    public var marathon: [JournalEvent] { summary.biggestDay.flatMap { days[$0.date] } ?? [] }
    /// A sizeable share of the viewings started after midnight.
    public var nightOwl: Bool { summary.afterMidnight * 100 >= max(1, summary.films + summary.episodes) * 15 }

    /// Nil when nothing was watched.
    public init?(events: [JournalEvent], start: Date, isMonth: Bool, goal: Int = 0, now: Date = Date(), calendar: Calendar = .current) {
        guard !events.isEmpty else { return nil }
        let events = events.sorted { $0.at < $1.at }
        // the summary's month or year is the one `now` falls in
        let s = JournalSummary(events: events, period: isMonth ? .month : .year, now: start, calendar: calendar)
        self.isMonth = isMonth
        self.start = start
        self.goal = goal
        summary = s
        running = calendar.isDate(now, equalTo: start, toGranularity: isMonth ? .month : .year)
        titles = JournalTitle.group(events)
        top = titles.sorted { $0.events.count != $1.events.count ? $0.events.count > $1.events.count : $0.last > $1.last }
        first = events.first
        latest = events.last
        days = Dictionary(grouping: events) { calendar.startOfDay(for: $0.date) }
        people = [(true, JournalRow.rows(events, by: \.directors)), (false, JournalRow.rows(events, by: \.cast))]
            .compactMap { director, rows in rows.first.flatMap { $0.titles >= 2 ? Person(isDirector: director, row: $0) : nil } }
        best = JournalTitle.group(events.filter { !$0.isEpisode && $0.rating >= 4 })
            .sorted { $0.event.rating != $1.event.rating ? $0.event.rating > $1.event.rating : $0.last > $1.last }
        oldest = titles.filter { !$0.isSeries && ($0.event.year ?? 0) > 0 }.min { $0.event.year! < $1.event.year! }

        var p: [Page] = [.intro, .totals]
        if !isMonth, titles.count > 1, first?.titleKey != latest?.titleKey { p.append(.bookends) }
        if !s.genres.isEmpty { p.append(.genre) }
        p.append(.days)
        if (s.biggestDay?.count ?? 0) >= 2 { p.append(.marathon) }
        if top[0].events.count > 1 { p.append(.titles) }
        if !people.isEmpty { p.append(.people) }
        p.append(.habits)
        if !isMonth, !s.decades.isEmpty { p.append(.decade) }
        if !best.isEmpty { p.append(.best) }
        pages = p + [.outro]
    }

    /// Up to `n` titles of some viewings to illustrate a page with, those with a picture first.
    public func faces(_ n: Int, where match: (JournalEvent) -> Bool = { _ in true }) -> [JournalTitle] {
        let all = JournalTitle.group(days.values.flatMap { $0.filter(match) })
        return Array((all.filter(\.hasPicture) + all.filter { !$0.hasPicture }).prefix(n))
    }
}

extension JournalTitle {
    public var hasPicture: Bool { event.imageId != nil || event.poster != nil }
}
