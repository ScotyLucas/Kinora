import SwiftUI
import KinoraKit

/// The period at a glance: its figures, how it went, and the best of it.
struct JournalOverviewPart: View {
    @Environment(JournalStore.self) private var store
    @Environment(\.metrics) private var metrics
    var summary: JournalSummary
    var facets: JournalFacets

    var body: some View {
        figures
        if store.period == .year && store.goal > 0 { JournalYearGoal(films: summary.films) }
        if store.canRecap {
            Button { store.openRecap() } label: {
                Label(store.period == .month ? L("Havi összefoglaló") : L("Éves összefoglaló"), systemImage: "play.fill").frame(maxWidth: metrics.regular ? nil : .infinity, minHeight: 30)
            }
            .buttonStyle(.bordered).tint(Theme.plasterBright).font(.subheadline.weight(.semibold)).controlSize(.large)
        }
        JournalTimeline(summary: summary)
        highlights
    }

    // MARK: - figures

    private struct Figure {
        var label: String, value: String
        var sub: String?
        var delta: Int?
        var unit: (Int) -> String = { $0.formatted() }
        var accent = false
        var open: () -> Void
    }

    private var all: [Figure] {
        let s = summary, p = store.previous
        var list = [
            Figure(label: L("Filmek"), value: s.films.formatted(), delta: p.map { s.films - $0.films }) { log(.films) },
            Figure(label: L("Epizódok"), value: s.episodes.formatted(), sub: s.shows > 0 ? L("{0} sorozatból", s.shows) : nil,
                   delta: p.map { s.episodes - $0.episodes }) { log(.episodes) },
            Figure(label: L("Nézési idő"), value: s.seconds < 3600 ? L("{0} perc", s.seconds / 60) : L("{0} óra", Int((Double(s.seconds) / 3600).rounded())),
                   sub: s.seconds >= 86400 ? L("≈ {0} teljes nap", (Double(s.seconds) / 86400).formatted(.number.precision(.fractionLength(1)))) : nil,
                   delta: p.map { Int((Double(s.seconds - $0.seconds) / 3600).rounded()) }, unit: { L("{0} óra", $0) }) { store.show(.facet(.time)) },
        ]
        if let share = s.topGenreShare, let g = facets.genres.first {
            list.append(Figure(label: L("Kedvenc műfaj"), value: g.name, sub: L("a nézéseid {0}%-a", share), accent: true) {
                store.show(g.name, JournalText.tally(g), g.events)
            })
        }
        return list
    }

    private func log(_ f: JournalStore.LogFilter) {
        store.query = ""
        store.filter = f
        store.part = .log
    }

    /// The period in four big numbers: two by two on a phone, in one row on an iPad, the favourite genre in amber.
    private var figures: some View {
        let cells = all, cols = metrics.regular ? 4 : 2
        let rows = stride(from: 0, to: cells.count, by: cols).map { Array(cells[$0..<min($0 + cols, cells.count)]) }
        return VStack(alignment: .leading, spacing: 8) {
            Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { c, cell in figure(cell, leading: c > 0) }
                    }
                }
            }
            .overlay(alignment: .top) { Rectangle().fill(Theme.rule).frame(height: 1) }
            if store.previous != nil {
                Text(store.period == .month ? L("A nyilak a múlt hónap ugyanennyi napjához mérnek.")
                     : store.period == .year ? L("A nyilak a tavalyi év ugyanezen pontjához mérnek.") : L("A nyilak az azt megelőző évhez mérnek."))
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
        }
    }

    private func figure(_ c: Figure, leading: Bool) -> some View {
        Button(action: c.open) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Text(c.label).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Theme.muted)
                }
                let value = Text(c.value).font(Theme.display(metrics.regular ? 56 : 48))
                    .foregroundStyle(c.accent ? Theme.amber : Theme.plasterBright).lineLimit(1)
                let delta = c.delta.map { d in
                    Text((d > 0 ? "▲ +" : d < 0 ? "▼ −" : "±") + c.unit(abs(d)))
                        .font(.footnote.weight(.semibold).monospacedDigit())
                        .foregroundStyle(d > 0 ? Theme.ok : Theme.muted)
                        .lineLimit(1)
                }
                // the change sits next to the number while both fit ("76 Stunden" in German does not), else under it
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) { value.fixedSize(); delta?.fixedSize() }
                    VStack(alignment: .leading, spacing: 2) { value.minimumScaleFactor(0.4); delta?.minimumScaleFactor(0.8) }
                }
                if let sub = c.sub { Text(sub).font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(.vertical, 16)
            .padding(.leading, leading ? 16 : 0)
            .padding(.trailing, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .leading) { if leading { Rectangle().fill(Theme.rule).frame(width: 1) } }
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
        .accessibilityElement(children: .combine)
    }

    // MARK: - the best of it

    @ViewBuilder private var highlights: some View {
        let director = facets.directors.first, actor = facets.cast.first
        let best = facets.bestRated
        if director != nil || actor != nil || !best.isEmpty {
            VStack(alignment: .leading, spacing: 24) {
                JournalSection(title: L("Legnézettebbek és legjobbak"))
                if let d = director { person(L("Legtöbbet nézett rendeződ"), d, L("Összes rendező"), .directors) }
                if let a = actor { person(L("Legtöbbet látott színészed"), a, L("Összes színész"), .cast) }
                if !best.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        lead(L("Amiket a legjobbra értékeltél"), nil, L("Összes értékelés"), .stars)
                        JournalStrip(titles: Array(best.prefix(12)))
                    }
                }
            }
        }
    }

    private func person(_ label: String, _ r: JournalRow, _ more: String, _ facet: JournalFacet) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            lead(label, r, more, facet)
            JournalStrip(titles: Array(JournalTitle.group(r.events).prefix(12)))
        }
    }

    /// What the strip below is about, whose titles they are, and the way to the whole list.
    private func lead(_ label: String, _ r: JournalRow?, _ more: String, _ facet: JournalFacet) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(r == nil ? .headline : .subheadline).foregroundStyle(r == nil ? Theme.plasterBright : Theme.muted)
                if let r {
                    Button { store.show(r.name, JournalText.tally(r), r.events) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.name).font(Theme.display(28, weight: .bold)).foregroundStyle(Theme.plasterBright).multilineTextAlignment(.leading)
                            Text(JournalText.tally(r)).font(.subheadline).foregroundStyle(Theme.plaster)
                        }
                        .frame(minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            Spacer(minLength: 0)
            Button { store.show(.facet(facet)) } label: {
                Text(more).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.amber).multilineTextAlignment(.trailing)
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}

/// The period day by day, month by month or year by year; the chosen bar shows its titles.
struct JournalTimeline: View {
    @Environment(JournalStore.self) private var store
    var summary: JournalSummary

    var body: some View {
        let s = summary
        let top = max(1, s.buckets.map(\.events.count).max() ?? 1)
        VStack(alignment: .leading, spacing: 14) {
            JournalSection(title: L("Idővonal"))
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .bottom, spacing: 0) {
                        ForEach(s.buckets) { b in bar(b, s.unit, top).id(b.key) }
                    }
                }
                .onAppear { if let k = store.selected { proxy.scrollTo(k, anchor: .center) } }
                .onChange(of: s.unit) { if let k = store.selected { proxy.scrollTo(k, anchor: .center) } }
            }
            if let b = s.buckets.first(where: { $0.key == store.selected }) {
                Button { store.show(Self.name(b, s.unit), nil, b.events) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(Self.name(b, s.unit)).font(Theme.display(26, weight: .bold)).foregroundStyle(Theme.plasterBright)
                        Spacer(minLength: 0)
                        Text(L("{0} nézés", b.events.count)).font(.subheadline).foregroundStyle(Theme.muted)
                        if !b.events.isEmpty { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted) }
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(b.events.isEmpty)
                .accessibilityElement(children: .combine)
                if b.events.isEmpty {
                    Text(L("Ekkor nem néztél semmit.")).foregroundStyle(Theme.muted)
                } else {
                    JournalStrip(titles: JournalTitle.group(b.events))
                    if s.unit == .month {
                        Button { store.openRecap(month: b) } label: { Label(L("Havi összefoglaló"), systemImage: "play.fill").frame(minHeight: 30) }
                            .buttonStyle(.bordered).tint(Theme.plasterBright).font(.subheadline.weight(.semibold))
                    }
                }
            }
        }
    }

    private func bar(_ b: JournalSummary.Bucket, _ unit: JournalPeriod.Unit, _ top: Int) -> some View {
        let on = b.key == store.selected
        return Button { store.selected = b.key } label: {
            VStack(spacing: 6) {
                Spacer(minLength: 0)
                RoundedRectangle(cornerRadius: 2)
                    .fill(on ? Theme.amber : b.events.isEmpty ? Theme.panel : Theme.muted.opacity(0.55))
                    .frame(width: unit == .day ? 14 : 30, height: b.events.isEmpty ? 3 : max(6, CGFloat(b.events.count) / CGFloat(top) * 120))
                Text(on || unit != .day || b.key == 1 || b.key % 5 == 0 ? Self.short(b, unit) : " ")
                    .font(.caption2.weight(on ? .bold : .regular))
                    .foregroundStyle(on ? Theme.plasterBright : Theme.muted)
                    .lineLimit(1)
                    .fixedSize()
            }
            .frame(width: unit == .day ? 22 : 44, height: 150)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(Self.name(b, unit)): \(L("{0} nézés", b.events.count))")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private static func short(_ b: JournalSummary.Bucket, _ unit: JournalPeriod.Unit) -> String {
        unit == .month ? b.start.formatted(.dateTime.month(.abbreviated)) : String(b.key)
    }

    static func name(_ b: JournalSummary.Bucket, _ unit: JournalPeriod.Unit) -> String {
        switch unit {
        case .day: b.start.formatted(.dateTime.month(.wide).day())
        case .month: b.start.formatted(.dateTime.year().month(.wide))
        case .year: String(b.key)
        }
    }
}

/// Goals of the month and year, and the challenges, which belong to no period.
struct JournalGoalsPart: View {
    @Environment(JournalStore.self) private var store
    var summary: JournalSummary

    var body: some View {
        let month = store.period == .month
        if month || store.period == .year {
            VStack(alignment: .leading, spacing: 18) {
                if !month { JournalYearGoal(films: summary.films) }
                if store.targets.allSatisfy({ month && $0.period != "month" }) && (month || store.goal == 0) {
                    Text(L("Még nincs célod. Tűzz ki egyet filmekre, órákra, epizódokra vagy egy műfajra.")).foregroundStyle(Theme.muted)
                }
                JournalTargets(targets: store.targets, events: store.events, monthOnly: month, canEdit: store.canEditGoal,
                               genres: Array(Set(store.events.flatMap(\.genres))).sorted()) {
                    Task { await store.loadExtras() }
                }
            }
        } else {
            Text(L("A célok az aktuális hónapra és évre szólnak. Válaszd fent az „Ez a hónap” vagy az „Idén” időszakot.")).foregroundStyle(Theme.muted)
        }
        JournalChallenges(challenges: store.challenges, canEdit: store.canEdit, open: { store.open($0) }) { Task { await store.loadExtras() } }
    }
}

struct JournalYearGoal: View {
    @Environment(JournalStore.self) private var store
    var films: Int
    @State private var goalEditing = false
    @State private var goalText = ""

    var body: some View {
        goal(films: films)
            .alert(L("Éves cél"), isPresented: $goalEditing) {
                TextField(L("Filmek száma"), text: $goalText).keyboardType(.numberPad)
                Button(L("Mentés")) {
                    if let v = Int(goalText.trimmingCharacters(in: .whitespaces)), (1...1000).contains(v) { store.setGoal(v) }
                }
                if store.goal > 0 { Button(L("Cél törlése"), role: .destructive) { store.setGoal(0) } }
                Button(L("Mégse"), role: .cancel) {}
            } message: {
                Text(L("Hány filmet szeretnél idén megnézni?"))
            }
    }

    /// The yearly film goal as a lit panel: the count against the goal, how the year is going, and the bar with today's mark.
    @ViewBuilder private func goal(films: Int) -> some View {
        let g = store.goal
        if g > 0 {
            let pace = JournalGoal.pace(films: films, goal: g)
            let ahead = films >= g || pace.ahead >= 0
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    Text(L("Éves cél")).font(Theme.display(26, weight: .bold)).foregroundStyle(Theme.plasterBright).accessibilityAddTraits(.isHeader)
                    Spacer()
                    if store.canEditGoal { Button(L("Módosítás")) { goalText = String(g); goalEditing = true }.font(.subheadline).tint(Theme.amber) }
                }
                Text(L("{0} / {1} film", films, g)).font(Theme.display(40)).foregroundStyle(Theme.plasterBright).lineLimit(1).minimumScaleFactor(0.6)
                Text(films >= g ? L("teljesítve!") : pace.ahead >= 0 ? L("{0} filmmel a terv előtt", pace.ahead) : L("{0} filmmel a terv mögött", -pace.ahead))
                    .font(.subheadline.weight(.semibold)).foregroundStyle(ahead ? Theme.ok : Theme.muted)
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.black)
                        Capsule().fill(Theme.amber).frame(width: geo.size.width * min(1, CGFloat(films) / CGFloat(g)))
                        Rectangle().fill(Theme.plasterBright).frame(width: 2, height: 20)
                            .offset(x: geo.size.width * min(1, CGFloat(pace.due) / CGFloat(g)) - 1)
                    }
                }
                .frame(height: 12)
                .padding(.vertical, 4)
                .accessibilityElement()
                .accessibilityLabel(L("Éves cél"))
                .accessibilityValue(L("{0} / {1} film", films, g))
            }
            .padding(18)
            .background(Theme.lacquer, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.rule, lineWidth: 1))
        }
    }
}
