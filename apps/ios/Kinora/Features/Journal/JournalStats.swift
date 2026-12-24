import SwiftUI
import KinoraKit

/// A statistic with a page of its own.
enum JournalFacet: Hashable, CaseIterable {
    case directors, cast, genres, series, countries, decades, when, time, stars, again, records

    /// By whom, what and how.
    static let groups: [[JournalFacet]] = [[.directors, .cast], [.genres, .series, .countries, .decades], [.when, .time, .stars, .again, .records]]

    static func groupName(_ i: Int) -> String { [L("Kitől"), L("Mit"), L("Hogyan")][i] }

    var name: String {
        switch self {
        case .directors: L("Rendezők")
        case .cast: L("Színészek")
        case .genres: L("Műfajok")
        case .series: L("Sorozatok")
        case .countries: L("Országok")
        case .decades: L("Évtizedek")
        case .when: L("Mikor nézel?")
        case .time: L("Nézési idő")
        case .stars: L("Értékelések")
        case .again: L("Újranézett filmek")
        case .records: L("Rekordok")
        }
    }
}

/// The statistics as a list: what each is about and its first line. Every one opens in full.
struct JournalStatsPart: View {
    @Environment(JournalStore.self) private var store
    var facets: JournalFacets
    var summary: JournalSummary

    var body: some View {
        ForEach(JournalFacet.groups.indices, id: \.self) { i in
            let rows = JournalFacet.groups[i].compactMap { f in lead(f).map { (facet: f, lead: $0) } }
            if !rows.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    JournalSection(title: JournalFacet.groupName(i))
                    ForEach(rows, id: \.facet) { r in
                        Button { store.show(.facet(r.facet)) } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(r.facet.name).font(.headline).foregroundStyle(Theme.plasterBright)
                                    Text(r.lead).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(2).multilineTextAlignment(.leading)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                            }
                            .padding(.vertical, 12)
                            .contentShape(Rectangle())
                            .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
                        }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    /// The first line of a statistic; nil when it has nothing to show.
    private func lead(_ f: JournalFacet) -> String? {
        func first(_ rows: [JournalRow]) -> String? { rows.first.map { "\(JournalFacetPage.label(f, $0)) · \(JournalText.tally($0))" } }
        switch f {
        case .directors: return first(facets.directors)
        case .cast: return first(facets.cast)
        case .genres: return facets.genres.first.map { g in [g.name, summary.topGenreShare.map { "\($0)%" }].compactMap { $0 }.joined(separator: " · ") }
        case .series: return facets.series.first.map { "\($0.name) · \(L("{0} epizód", $0.events.count))" }
        case .countries: return first(facets.countries)
        case .decades: return first(facets.decades)
        case .when: return "\(JournalView.weekdayName(summary.busiestWeekday)) · \(L("{0} óra között", "\(summary.peakHour)–\((summary.peakHour + 1) % 24)"))"
        case .time: return summary.seconds > 0 ? JournalText.duration(summary.seconds) : nil
        case .stars:
            if let avg = facets.averageRating { return L("Átlagosan {0} csillagot adsz", JournalFacetPage.average(avg)) }
            return facets.unrated.isEmpty || !store.canEdit ? nil : "\(L("Még nem értékelted")) · \(JournalText.tally(facets.unrated))"
        case .again: return facets.again.first.map { "\($0.name) · \(L("{0} nézés", $0.events.count))" }
        case .records: return facets.records.first.map { let r = JournalText.record($0); return "\(r.name): \(r.value)" }
        }
    }
}

/// One statistic in full; each line opens its titles.
struct JournalFacetPage: View {
    @Environment(JournalStore.self) private var store
    @Environment(\.metrics) private var metrics
    var facet: JournalFacet

    var body: some View {
        JournalScroll(spacing: 20) {
            JournalHeading(title: facet.name, sub: JournalView.periodLead(store.period))
            if let f = store.facets, let s = store.summary { content(f, s) }
        }
        .navigationTitle(facet.name)
        .modifier(HiddenBarTitle())
    }

    static func label(_ f: JournalFacet, _ r: JournalRow) -> String {
        guard f == .countries else { return r.name }
        let flag = JournalCountry.flag(r.id), name = JournalCountry.name(r.id)
        return flag.isEmpty ? name : "\(flag) \(name)"
    }

    static func average(_ v: Double) -> String { v.formatted(.number.precision(.fractionLength(1)).locale(Language.shared.locale)) }

    @ViewBuilder private func content(_ f: JournalFacets, _ s: JournalSummary) -> some View {
        switch facet {
        case .directors: rows(f.directors)
        case .cast: rows(f.cast)
        case .countries: rows(f.countries)
        case .decades: rows(f.decades)
        case .genres:
            let count = Dictionary(s.genres.map { ($0.name, $0.count) }, uniquingKeysWith: { a, _ in a })
            let top = Double(max(1, s.genres.first?.count ?? 1))
            LazyVStack(spacing: 0) {
                ForEach(f.genres) { r in
                    let n = count[r.id] ?? 0
                    row(r.name, "\(Int((Double(n) / Double(max(1, s.genreBase)) * 100).rounded()))%", JournalText.tally(r), Double(n) / top) {
                        store.show(r.name, JournalText.tally(r), r.events)
                    }
                }
            }
        case .series:
            let top = Double(max(1, f.series.first?.events.count ?? 1))
            LazyVStack(spacing: 0) {
                ForEach(f.series) { r in
                    row(r.name, L("{0} epizód", r.events.count), JournalText.duration(r.seconds), Double(r.events.count) / top) { store.show(r.name, nil, r.events) }
                }
            }
        case .time:
            let top = Double(max(1, f.byTime.first?.seconds ?? 1))
            LazyVStack(spacing: 0) {
                ForEach(f.byTime) { t in
                    row(t.name, JournalText.duration(t.seconds), t.isSeries ? L("{0} epizód", t.events.count) : t.events.count > 1 ? L("{0} nézés", t.events.count) : nil,
                        Double(t.seconds) / top) { store.show(t.name, nil, t.events) }
                }
            }
        case .again:
            LazyVGrid(columns: metrics.posterGrid, alignment: .leading, spacing: 20) { ForEach(f.again) { JournalTitleCard(title: $0) } }
        case .stars: stars(f)
        case .when: when(f, s)
        case .records:
            LazyVStack(spacing: 0) {
                ForEach(f.records) { r in
                    let t = JournalText.record(r)
                    row(t.name, t.value, t.sub, nil) { store.show(t.name, "\(t.value) · \(t.sub)", r.events) }
                }
            }
        }
    }

    private func rows(_ list: [JournalRow]) -> some View {
        let top = Double(max(1, list.first?.titles ?? 1))
        return LazyVStack(spacing: 0) {
            ForEach(list) { r in
                row(Self.label(facet, r), JournalText.tally(r), nil, Double(r.titles) / top) { store.show(Self.label(facet, r), JournalText.tally(r), r.events) }
            }
        }
    }

    /// A name, its value and a bar against the first line's.
    private func row(_ name: String, _ value: String, _ sub: String?, _ share: Double?, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 7) {
                    // side by side while both fit, else the value goes under the name
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(name).foregroundStyle(Theme.plasterBright).fixedSize()
                            Spacer(minLength: 0)
                            Text(value).font(.subheadline).monospacedDigit().foregroundStyle(Theme.plaster).fixedSize()
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(name).foregroundStyle(Theme.plasterBright).multilineTextAlignment(.leading)
                            Text(value).font(.subheadline).monospacedDigit().foregroundStyle(Theme.plaster)
                        }
                    }
                    if let share {
                        GeometryReader { g in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Theme.raised)
                                Capsule().fill(share >= 1 ? Theme.amber : Theme.muted).frame(width: max(4, g.size.width * min(1, share)))
                            }
                        }
                        .frame(height: 5)
                        .accessibilityHidden(true)
                    }
                    if let sub { Text(sub).font(.caption).foregroundStyle(Theme.muted) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
            }
            .padding(.vertical, 12)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func stars(_ f: JournalFacets) -> some View {
        if let avg = f.averageRating { Text(L("Átlagosan {0} csillagot adsz", Self.average(avg))).font(.headline).foregroundStyle(Theme.plaster) }
        let top = Double(max(1, f.stars.map(\.films).max() ?? 1))
        VStack(spacing: 0) {
            ForEach(f.stars) { r in
                row(String(repeating: "★", count: Int(r.id) ?? 0), JournalText.tally(r), nil, Double(r.films) / top) {
                    store.show(L("{0} csillag", Int(r.id) ?? 0), JournalText.tally(r), r.events)
                }
                .accessibilityLabel("\(L("{0} csillag", Int(r.id) ?? 0)), \(JournalText.tally(r))")
            }
            if !f.unrated.isEmpty && store.canEdit {
                row(L("Még nem értékelted"), JournalText.tally(f.unrated), nil, nil) { store.show(L("Még nem értékelted"), JournalText.tally(f.unrated), f.unrated) }
            }
        }
    }

    @ViewBuilder private func when(_ f: JournalFacets, _ s: JournalSummary) -> some View {
        let cal = Calendar.current
        let hour = L("{0} óra között", "\(s.peakHour)–\((s.peakHour + 1) % 24)")
        VStack(spacing: 0) {
            row(L("Csúcsidő"), hour, L("{0} nézés", s.hours[s.peakHour]), nil) {
                store.show(hour, nil, store.events.filter { cal.component(.hour, from: $0.date) == s.peakHour })
            }
            row(L("Legaktívabb nap"), JournalView.weekdayName(s.busiestWeekday), L("{0} nézés", s.weekdays[s.busiestWeekday]), nil) {
                store.show(JournalView.weekdayName(s.busiestWeekday), nil, f.grid[s.busiestWeekday].flatMap { $0 })
            }
            if s.afterMidnight > 0 {
                row(L("Éjfél után"), L("{0} nézés", s.afterMidnight), nil, nil) {
                    store.show(L("Éjfél után"), nil, store.events.filter { cal.component(.hour, from: $0.date) < 5 })
                }
            }
        }
        VStack(alignment: .leading, spacing: 14) {
            JournalSection(title: L("Napszakok"))
            JournalWeekGrid(grid: f.grid)
        }
    }
}

/// The week in three-hour bands. A cell, a day or a band opens what was watched then.
struct JournalWeekGrid: View {
    @Environment(JournalStore.self) private var store
    var grid: [[[JournalEvent]]]

    var body: some View {
        let top = max(1, grid.flatMap { $0 }.map(\.count).max() ?? 1)
        Grid(horizontalSpacing: 3, verticalSpacing: 3) {
            GridRow {
                Color.clear.gridCellUnsizedAxes([.horizontal, .vertical])
                ForEach(0..<7, id: \.self) { d in head(JournalView.weekdayName(d, short: true), JournalView.weekdayName(d), grid[d].flatMap { $0 }) }
            }
            ForEach(0..<8, id: \.self) { b in
                GridRow {
                    head(JournalText.hours(b), L("{0} óra között", JournalText.hours(b)), grid.flatMap { $0[b] })
                    ForEach(0..<7, id: \.self) { d in cell(d, b, top) }
                }
            }
        }
    }

    private func head(_ short: String, _ long: String, _ events: [JournalEvent]) -> some View {
        Button { store.show(long, nil, events) } label: {
            Text(short).font(.caption).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                .foregroundStyle(events.isEmpty ? Theme.muted : Theme.plaster)
                .frame(minWidth: 34, minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(events.isEmpty)
        .accessibilityLabel("\(long): \(L("{0} nézés", events.count))")
    }

    @ViewBuilder private func cell(_ d: Int, _ b: Int, _ top: Int) -> some View {
        let events = grid[d][b]
        let name = "\(JournalView.weekdayName(d)), \(L("{0} óra között", JournalText.hours(b)))"
        let share = Double(events.count) / Double(top)
        if events.isEmpty {
            RoundedRectangle(cornerRadius: 3).fill(Theme.panel).frame(maxWidth: .infinity, minHeight: 44).accessibilityHidden(true)
        } else {
            Button { store.show(name, nil, events) } label: {
                RoundedRectangle(cornerRadius: 3).fill(Theme.panel)
                    .overlay { RoundedRectangle(cornerRadius: 3).fill(Theme.amber.opacity(0.2 + 0.8 * share)) }
                    .overlay {
                        Text(events.count.formatted()).font(.caption.weight(.semibold)).monospacedDigit()
                            .foregroundStyle(share > 0.45 ? Theme.amberInk : Theme.plasterBright)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(name): \(L("{0} nézés", events.count))")
        }
    }
}
