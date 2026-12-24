import SwiftUI
import KinoraKit

/// Where a figure of the Napló leads.
enum JournalRoute: Hashable {
    case facet(JournalFacet)
    case titles(JournalPage)
}

/// The titles behind a figure. The viewings are the ones it was counted from; stars given on the page do not
/// reorder or empty it.
struct JournalPage: Hashable {
    var title: String
    var sub: String?
    var events: [JournalEvent]
}

/// What the open Napló knows: the period, its viewings and everything worked out from them. The pages opened from
/// it read the stars and the deletions here, so a change shows everywhere at once.
@MainActor @Observable
final class JournalStore {
    enum Part: CaseIterable { case overview, log, stats, goals }
    enum LogFilter: CaseIterable { case all, films, episodes, abandoned }

    private let model: AppModel

    var path = NavigationPath()
    var period: JournalPeriod
    var part = Part.overview
    var filter = LogFilter.all
    var query = ""
    /// The chosen bar of the timeline.
    var selected: Int?
    /// The story on screen.
    var recap: JournalRecap?
    var actionError: String?

    private(set) var events: [JournalEvent] = []
    private(set) var summary: JournalSummary?
    private(set) var facets: JournalFacets?
    /// The same stretch of the period before, for the arrows next to the numbers (nil: nothing to compare with).
    private(set) var previous: JournalSummary?
    private(set) var targets: [JournalTarget] = []
    private(set) var challenges: [JournalChallenge] = []
    private(set) var abandoned: [Item] = []
    /// The picture the share button sends, once it is drawn.
    private(set) var card: Image?
    private(set) var error: String?
    /// Counts the changes of `events`, for what is worked out from them on the pages.
    private(set) var version = 0

    /// The period `events` belongs to; another one while the chosen period is loading.
    private var loaded: JournalPeriod?
    /// The stars by `ratingKey`.
    private var ratings: [String: Int] = [:]
    /// Viewings deleted here: a page that is already open still lists them in what it was given.
    private var removed: Set<Int64> = []
    /// How deep the stack was when a title's own page was opened.
    private var itemDepth: Int?
    /// The bucket to select on the first load instead of the latest one, and the story to open.
    private var startBucket: Int?
    private var startRecap: AppModel.JournalStory?

    init(model: AppModel) {
        self.model = model
        period = model.journalStart?.period ?? .month
        startBucket = model.journalStart?.bucket
        startRecap = model.journalOpenRecap
    }

    /// The figures on screen are those of the period before the chosen one.
    var isStale: Bool { loaded != nil && loaded != period }

    // MARK: - what the profile may do

    /// Journal changes the server allows: not from a kids profile.
    var canEdit: Bool { model.me?.profile != nil && model.me?.profile?.isKids != true }
    /// The server refuses profile changes from a kids profile and on a device locked to one profile.
    var canEditGoal: Bool { canEdit && model.me?.profileLocked != true }
    var goal: Int { model.me?.profile?.journalGoal ?? 0 }

    /// The story of this month or year any time; last year's only from January 1 to 15.
    var canRecap: Bool {
        guard let summary, !summary.isEmpty, !isStale else { return false }
        if period == .year || period == .month { return true }
        guard period == .lastYear else { return false }
        let c = Calendar.current.dateComponents([.month, .day], from: Date())
        return c.month == 1 && (c.day ?? 99) <= 15
    }

    /// Opens the story of the period, or of one of its months.
    func openRecap(month: JournalSummary.Bucket? = nil) {
        if let month {
            recap = JournalRecap(events: month.events, start: month.start, isMonth: true)
        } else if canRecap {
            recap = JournalRecap(events: events, start: period.range().from, isMonth: period == .month, goal: period == .year ? goal : 0)
        }
    }

    /// Goals are left out where there are none and none can be set.
    var parts: [Part] {
        Part.allCases.filter { $0 != .goals || canEdit || goal > 0 || !targets.isEmpty || !challenges.isEmpty }
    }

    // MARK: - loading

    func load() async {
        let period = period, r = period.range()
        do {
            let evs = try await model.api { try await $0.journal(from: r.from, to: r.to) }
            var before: [JournalEvent] = []
            if let pr = period.previousRange() {
                before = (try? await model.api { try await $0.journal(from: pr.from, to: pr.to) }) ?? []
            }
            let (s, f, prev) = await Task.detached { [before] in
                let s = JournalSummary(events: evs, period: period)
                return (s, JournalFacets(events: evs, summary: s), before.isEmpty ? nil : JournalSummary(events: before, period: period))
            }.value
            guard !Task.isCancelled, period == self.period else { return }
            let same = loaded == period
            events = evs
            summary = s
            facets = f
            previous = prev
            loaded = period
            ratings = [:]
            for e in evs.sorted(by: { $0.at > $1.at }) where e.rating > 0 && ratings[Self.ratingKey(e)] == nil { ratings[Self.ratingKey(e)] = e.rating }
            version += 1
            let wanted = startBucket ?? (same ? selected : nil)
            selected = wanted.flatMap { k in s.buckets.contains { $0.key == k } ? k : nil } ?? s.latestBucket?.key
            let month = s.unit == .month ? s.buckets.first { $0.key == startBucket } : nil
            startBucket = nil
            error = nil
            switch startRecap {
            case .period: openRecap()
            case .month: if let month { openRecap(month: month) }
            case nil: break
            }
            startRecap = nil
            card = nil
            await loadExtras()
            let picture = await renderCard(s, lead: JournalView.periodLead(period))
            if !Task.isCancelled, period == self.period { card = picture }
        } catch {
            guard !Task.isCancelled, period == self.period else { return }
            // the figures of the period on screen stay; another period's are not shown under this one's name
            if loaded != period { summary = nil; facets = nil; events = []; loaded = nil; self.error = error.localizedDescription }
        }
    }

    /// Goals, challenges and the unfinished titles; none of them is needed for the rest, so a failure leaves them out.
    func loadExtras() async {
        async let t = try? model.api { try await $0.journalTargets() }
        async let c = try? model.api { try await $0.journalChallenges() }
        async let a = try? model.api { try await $0.journalAbandoned() }
        let (tt, cc, aa) = await (t, c, a)
        guard !Task.isCancelled else { return }
        targets = tt ?? []
        challenges = cc ?? []
        abandoned = aa ?? []
        if !parts.contains(part) { part = .overview }
    }

    func retry() {
        error = nil
        Task { await load() }
    }

    // MARK: - stars, goals and deleting

    /// The viewings that share their stars: a film's, or those of one episode.
    private static func ratingKey(_ e: JournalEvent) -> String {
        e.isEpisode ? "e\(e.itemId.map { "i\($0)" } ?? String(e.id))" : e.titleKey
    }

    func rating(_ e: JournalEvent) -> Int { ratings[Self.ratingKey(e)] ?? 0 }
    func canRate(_ e: JournalEvent) -> Bool { canEdit && e.id > 0 }

    /// They show at once and go back if the server refuses them.
    func rate(_ e: JournalEvent, _ stars: Int) {
        let before = rating(e)
        apply(e, stars)
        Task {
            do { try await model.api { try await $0.setJournalRating(event: e.id, rating: stars) } } catch {
                apply(e, before)
                actionError = error.localizedDescription
            }
        }
    }

    private func apply(_ e: JournalEvent, _ stars: Int) {
        let key = Self.ratingKey(e)
        ratings[key] = stars
        for i in events.indices where Self.ratingKey(events[i]) == key { events[i].rating = stars }
        if let summary { facets = JournalFacets(events: events, summary: summary) }
        version += 1
    }

    /// `events` without the ones deleted since.
    func live(_ events: [JournalEvent]) -> [JournalEvent] {
        removed.isEmpty ? events : events.filter { !removed.contains($0.id) }
    }

    func canDelete(_ e: JournalEvent) -> Bool { canEdit && e.isManual && e.id > 0 }

    func delete(_ e: JournalEvent) async {
        do {
            try await model.api { try await $0.deleteJournalViewing(e.id) }
            removed.insert(e.id)
            await load()
        } catch { actionError = error.localizedDescription }
    }

    func setGoal(_ v: Int) {
        Task {
            do { try await model.setJournalGoal(v) } catch { actionError = error.localizedDescription }
        }
    }

    // MARK: - going places

    func show(_ route: JournalRoute) { path.append(route) }
    func show(_ title: String, _ sub: String? = nil, _ events: [JournalEvent]) { path.append(JournalRoute.titles(JournalPage(title: title, sub: sub, events: events))) }

    /// A viewing's film or episode in the library.
    func open(_ e: JournalEvent) {
        guard let id = e.itemId else { return }
        Task {
            do { open(try await model.api { try await $0.item(id) }.item) } catch { actionError = error.localizedDescription }
        }
    }

    func open(_ item: Item) {
        path.append(item)
        if itemDepth == nil { itemDepth = path.count }
    }

    /// Back from a title's own page: it may have new stars or viewings.
    func pathChanged() {
        guard let d = itemDepth, path.count < d else { return }
        itemDepth = nil
        Task { await load() }
    }

    // MARK: - sharing

    func shareText(_ s: JournalSummary) -> String {
        var t = "\(JournalView.periodLead(period)): \(L("{0} filmet", s.films)) \(L("és {0} epizódot láttál.", s.episodes))"
        if let g = s.genres.first { t += " " + L("Kedvenc műfaj") + ": " + g.name + "." }
        return t + " — Kinora"
    }

    /// Draws the share card with the posters of the most watched titles (those already loadable).
    func renderCard(_ s: JournalSummary, lead: String) async -> Image? {
        guard !s.isEmpty else { return nil }
        let all = s.buckets.flatMap(\.events)
        var posters: [UIImage] = []
        if let client = model.client, let server = model.server?.id {
            var count: [Int: Int] = [:], order: [Int] = []
            for e in all { if let id = e.imageId { if count[id] == nil { order.append(id) }; count[id, default: 0] += 1 } }
            let top = order.enumerated().sorted { (count[$0.1]!, $0.0) > (count[$1.1]!, $1.0) }.map(\.1).prefix(8)
            for id in top where posters.count < 4 {
                if let img = await ArtworkCache.shared.load(client: client, server: server, id: id, kind: .poster) { posters.append(img) }
            }
        }
        let titles = Dictionary(grouping: all, by: \.showTitle).mapValues(\.count)
            .sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }.map(\.key)
        let r = ImageRenderer(content: JournalShareCard(summary: s, lead: lead, posters: posters, titles: titles)
            .environment(\.colorScheme, .dark))
        r.scale = 3
        return r.uiImage.map { Image(uiImage: $0) }
    }
}

/// The Napló's recurring wordings.
enum JournalText {
    /// "3 film · 1 sorozat"
    static func tally(films: Int, series: Int) -> String {
        var t: [String] = []
        if films > 0 || series == 0 { t.append(L("{0} film", films)) }
        if series > 0 { t.append(L("{0} sorozat", series)) }
        return t.joined(separator: " · ")
    }

    static func tally(_ r: JournalRow) -> String { tally(films: r.films, series: r.series) }

    static func tally(_ events: [JournalEvent]) -> String { tally(JournalRow(id: "", name: "", events: events)) }

    static func duration(_ seconds: Int) -> String {
        if seconds < 3600 { return L("{0} perc", seconds / 60) }
        return Duration.seconds(seconds / 60 * 60).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated).locale(Language.shared.locale))
    }

    static func day(_ d: Date) -> String {
        let sameYear = Calendar.current.isDate(d, equalTo: Date(), toGranularity: .year)
        return sameYear ? d.formatted(.dateTime.month(.abbreviated).day()) : d.formatted(.dateTime.year().month(.abbreviated).day())
    }

    static func span(_ a: Date, _ b: Date) -> String { Calendar.current.isDate(a, inSameDayAs: b) ? day(a) : "\(day(a)) – \(day(b))" }

    /// "S01E02", or nil for a film.
    static func number(_ e: JournalEvent) -> String? {
        guard e.isEpisode, let s = e.season, let n = e.episode else { return nil }
        return L("S{0:00}E{1:00}", s, n)
    }

    static func hours(_ band: Int) -> String { "\(band * 3)–\(band * 3 + 3)" }

    static func record(_ r: JournalRecord) -> (name: String, value: String, sub: String) {
        switch r.kind {
        case .streak: (L("Legtöbb egymást követő nap"), L("{0} nap", r.count), span(r.start, r.end))
        case .day: (L("Legtöbb egy nap alatt"), L("{0} nézés", r.count), day(r.start))
        case .week: (L("Legerősebb hét"), L("{0} nézés", r.count), L("{0} hete", day(r.start)))
        case .binge(let s): (L("Darálás: {0}", s), L("{0} epizód", r.count), L("{0} hétvégéje", day(r.start)))
        }
    }
}
