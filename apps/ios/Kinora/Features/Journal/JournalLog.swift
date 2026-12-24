import SwiftUI
import KinoraKit

/// The viewings as a diary, with a search and the kinds to narrow it to.
struct JournalLogPart: View {
    @Environment(JournalStore.self) private var store

    /// What the list is worked out from.
    private struct Key: Equatable { var filter: JournalStore.LogFilter, query: String, version: Int }
    private var key: Key { Key(filter: store.filter, query: store.query, version: store.version) }
    @State private var days: [JournalDay] = []
    @State private var shown: Key?
    /// Days whose run of episodes is open, by day and series.
    @State private var unfolded: Set<String> = []

    var body: some View {
        @Bindable var store = store
        VStack(alignment: .leading, spacing: 14) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) { ForEach(JournalStore.LogFilter.allCases, id: \.self) { chip($0) } }
            }
            .scrollClipDisabled()
            if store.filter != .abandoned {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted).accessibilityHidden(true)
                    TextField(L("Keresés cím, rendező vagy színész szerint"), text: $store.query)
                        .autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.search)
                    if !store.query.isEmpty {
                        Button { store.query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted).frame(width: 44, height: 44).contentShape(Rectangle()) }
                            .buttonStyle(.plain).accessibilityLabel(L("Törlés"))
                    }
                }
                .padding(.leading, 12)
                .frame(minHeight: 44)
                .background(Theme.panel, in: .rect(cornerRadius: 6))
                .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.rule) }
            }
        }
        .task(id: key) {
            // typing settles first; the first list comes at once
            if shown != nil, shown?.query != key.query { try? await Task.sleep(for: .milliseconds(180)) }
            guard !Task.isCancelled else { return }
            let key = key, events = filtered(key.filter)
            let result = await Task.detached { JournalDay.diary(JournalSearch.filter(events, key.query)) }.value
            guard !Task.isCancelled else { return }
            days = result
            shown = key
        }
        if store.filter == .abandoned {
            JournalAbandoned(items: store.abandoned, open: { store.open($0) }) { Task { await store.loadExtras() } }
        } else if days.isEmpty {
            if shown != nil { Text(L("Nincs találat.")).foregroundStyle(Theme.muted).padding(.vertical, 24) }
        } else {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(Array(days.enumerated()), id: \.element.id) { i, day in
                    if i == 0 || !Calendar.current.isDate(day.date, equalTo: days[i - 1].date, toGranularity: .month) {
                        JournalSection(title: day.date.formatted(.dateTime.year().month(.wide))).padding(.top, i == 0 ? 0 : 28)
                    }
                    dayRow(day)
                }
            }
        }
    }

    private func filtered(_ f: JournalStore.LogFilter) -> [JournalEvent] {
        switch f {
        case .films: store.events.filter { !$0.isEpisode }
        case .episodes: store.events.filter(\.isEpisode)
        default: store.events
        }
    }

    @ViewBuilder private func chip(_ f: JournalStore.LogFilter) -> some View {
        let (name, count): (String, Int) = switch f {
        case .all: (L("Mind"), store.events.count)
        case .films: (L("Filmek"), store.summary?.films ?? 0)
        case .episodes: (L("Epizódok"), store.summary?.episodes ?? 0)
        case .abandoned: (L("Félbehagyva"), store.abandoned.count)
        }
        if f != .abandoned || count > 0 || store.filter == .abandoned {
            Button { store.filter = f } label: { FilterChip(text: "\(name) \(count.formatted())", on: store.filter == f, menu: false).frame(minHeight: 44) }
                .buttonStyle(.plain)
                .accessibilityAddTraits(store.filter == f ? .isSelected : [])
        }
    }

    /// The day on the left, what was watched on the right.
    private func dayRow(_ day: JournalDay) -> some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 0) {
                Text(day.date.formatted(.dateTime.day(.defaultDigits).locale(Locale(identifier: "en")))).font(Theme.display(26, weight: .bold)).monospacedDigit().foregroundStyle(Theme.plasterBright)
                Text(day.date.formatted(.dateTime.weekday(.abbreviated))).font(.caption).foregroundStyle(Theme.muted)
            }
            .frame(width: 40)
            .padding(.top, 12)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(day.date.formatted(.dateTime.month(.wide).day().weekday(.wide)))
            .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(day.entries) { entry in
                    switch entry {
                    case .one(let e): JournalLogRow(event: e)
                    case .run(let t): run(t, "\(day.date.timeIntervalSince1970)|\(t.id)")
                    }
                }
            }
        }
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
    }

    /// A day's many episodes of one series: one line, open to each of them.
    @ViewBuilder private func run(_ t: JournalTitle, _ id: String) -> some View {
        let open = unfolded.contains(id)
        Button { if open { unfolded.remove(id) } else { unfolded.insert(id) } } label: {
            JournalLogLine(event: t.event, name: t.name, sub: [L("{0} epizód", t.events.count), range(t)].compactMap { $0 }.joined(separator: " · "),
                           icon: open ? "chevron.up" : "chevron.down")
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        if open { ForEach(Array(t.events.enumerated()), id: \.offset) { _, e in JournalLogRow(event: e, inRun: true) } }
    }

    /// "S01E02 – S01E05"
    private func range(_ t: JournalTitle) -> String? {
        let sorted = t.events.sorted { ($0.season ?? 0, $0.episode ?? 0) < ($1.season ?? 0, $1.episode ?? 0) }
        guard let a = sorted.first.flatMap(JournalText.number), let b = sorted.last.flatMap(JournalText.number) else { return nil }
        return a == b ? a : "\(a) – \(b)"
    }
}

/// A viewing in the diary; it opens the title with all its viewings in the period.
private struct JournalLogRow: View {
    @Environment(JournalStore.self) private var store
    var event: JournalEvent
    var inRun = false
    @State private var deleting = false

    var body: some View {
        let time = event.date.formatted(date: .omitted, time: .shortened)
        let sub = event.isEpisode
            ? [inRun ? nil : JournalText.number(event), inRun ? nil : event.title, time].compactMap { $0 }.joined(separator: " · ")
            : [event.year.map(String.init), time, event.isManual ? L("Kézzel felvett") : nil].compactMap { $0 }.joined(separator: " · ")
        Button { store.show(event.showTitle, nil, store.events.filter { $0.titleKey == event.titleKey }) } label: {
            JournalLogLine(event: event, name: inRun ? [JournalText.number(event), event.title].compactMap { $0 }.joined(separator: " · ") : event.showTitle,
                           sub: sub, stars: event.isEpisode ? 0 : store.rating(event), art: !inRun)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .contextMenu {
            if event.itemId != nil { Button { store.open(event) } label: { Label(L("Adatlap"), systemImage: "info.circle") } }
            if store.canDelete(event) { Button(role: .destructive) { deleting = true } label: { Label(L("Nézés törlése"), systemImage: "trash") } }
        }
        .journalDelete(event, isPresented: $deleting)
    }
}

private struct JournalLogLine: View {
    var event: JournalEvent
    var name: String
    var sub: String
    var stars = 0
    var icon = "chevron.right"
    var art = true

    var body: some View {
        HStack(spacing: 12) {
            if art { JournalPoster(event: event, radius: 4).frame(width: 40) } else { Color.clear.frame(width: 40, height: 1) }
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(art ? .body.weight(.semibold) : .subheadline).foregroundStyle(art ? Theme.plasterBright : Theme.plaster)
                    .lineLimit(2).multilineTextAlignment(.leading)
                Text(sub).font(.caption).foregroundStyle(Theme.muted).lineLimit(2).multilineTextAlignment(.leading)
                if stars > 0 { JournalStars(rating: stars, size: 10) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: icon).font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
        }
        .padding(.vertical, 8)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}
