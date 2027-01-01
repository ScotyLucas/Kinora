import SwiftUI
import KinoraKit

extension View {
    /// A chip is drawn lower than a finger needs: the room around it answers too.
    func tapArea() -> some View { frame(minHeight: 44).contentShape(.rect) }
}

/// One filter of the iPad and Mac row: a pill that opens its list.
struct LibraryFilterPill: View {
    @Environment(AppModel.self) private var model
    var browser: LibraryBrowser
    var field: LibraryFilter.Field
    @State private var open = false

    var body: some View {
        let picked = browser.filter.picked(field, browser.facets)
        Button { open = true } label: {
            FilterChip(text: browser.filter.summary(field, browser.facets), on: !picked.isEmpty, logo: picked.count == 1 ? picked[0].logo : nil)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(field.label)
        .accessibilityValue(picked.map(\.label).joined(separator: ", "))
        .popover(isPresented: $open, arrowEdge: .top) {
            LibraryFilterChecklist(browser: browser, field: field) { if !field.isMultiple { open = false } }
                .frame(width: 320, height: height)
                .presentationBackground(Theme.panel)
                .sheetEnvironment(model)
        }
    }

    /// As high as its rows, up to a limit; then it scrolls.
    private var height: CGFloat {
        let n = browser.filter.options(field, browser.facets).count
        return min(CGFloat(n) * 44 + 16 + (n > LibraryFilterChecklist.searchFrom ? 56 : 0) + (field == .streaming ? 48 : 0), 460)
    }
}

/// The choices of one filter with the number of their titles; a long list can be searched.
struct LibraryFilterChecklist: View {
    static let searchFrom = 15
    var browser: LibraryBrowser
    var field: LibraryFilter.Field
    /// After a tap: a list with one choice closes.
    var picked: () -> Void = {}
    @State private var search = ""

    private var all: [LibraryFilter.Option] { browser.filter.options(field, browser.facets) }

    private var rows: [LibraryFilter.Option] {
        let q = search.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? all : all.filter { $0.label.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }

    var body: some View {
        VStack(spacing: 0) {
            if all.count > Self.searchFrom {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
                    TextField(L("Keresés"), text: $search).textFieldStyle(.plain).autocorrectionDisabled()
                }
                .font(.subheadline)
                .padding(.horizontal, 12)
                .frame(height: 40)
                .background(Theme.raised, in: .rect(cornerRadius: 10))
                .padding(.horizontal, 12)
                .padding(.top, 12)
            }
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(rows) { o in
                        let on = browser.filter.contains(o.choice)
                        Button {
                            browser.filter.toggle(o.choice)
                            Haptic.select.play()
                            picked()
                        } label: { row(o, on: on) }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? .isSelected : [])
                    }
                    if field == .streaming, let region = browser.facets?.region?.nilWhenEmpty {
                        LibraryRegionNote(region: region).padding(.horizontal, 16).padding(.vertical, 8)
                    }
                }
                .padding(.vertical, 8)
            }
        }
    }

    private func row(_ o: LibraryFilter.Option, on: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "checkmark").font(.subheadline.weight(.bold))
                .foregroundStyle(o.isAny ? Theme.plaster : Theme.amber).opacity(on ? 1 : 0)
                .frame(width: 18)
            if let logo = o.logo, let url = URL(string: logo) {
                AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                    .frame(width: 22, height: 22).clipShape(.rect(cornerRadius: 5)).accessibilityHidden(true)
            }
            Text(o.label).foregroundStyle(Theme.plasterBright).lineLimit(1)
            Spacer(minLength: 8)
            if let n = o.count { Text("\(n)").monospacedDigit().foregroundStyle(Theme.muted) }
        }
        .font(.subheadline)
        .padding(.horizontal, 14)
        .frame(height: 44)
        .contentShape(.rect)
    }
}

/// Whose streaming offer the services are counted from.
struct LibraryRegionNote: View {
    var region: String
    var body: some View {
        Text(L("A streaming-kínálat országa: {0}", DiscoverFilterBar.region(region)))
            .font(.caption).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension String {
    var nilWhenEmpty: String? { isEmpty ? nil : self }
}

/// The phone's filters on one sheet; every tap narrows the library behind it at once.
struct LibraryFilterSheet: View {
    @Environment(\.dismiss) private var dismiss
    var browser: LibraryBrowser
    /// The sheet shows this many genres, the rest are a tap away.
    private let genresShown = 7

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    ForEach([LibraryFilter.Field.streaming, .genre, .rating, .runtime, .years].filter(browser.fields.contains)) { section($0) }
                    VStack(spacing: 0) {
                        Divider().overlay(Theme.rule)
                        Toggle(L("Csak kedvencek"), isOn: Binding(get: { browser.filter.favorites }, set: { browser.filter.favorites = $0 }))
                            .tint(Theme.amber)
                            .frame(minHeight: 52)
                        if browser.fields.contains(.tag) {
                            Divider().overlay(Theme.rule)
                            NavigationLink(value: LibraryFilter.Field.tag) {
                                HStack {
                                    Text(L("Címkék"))
                                    Spacer(minLength: 12)
                                    Text(browser.filter.picked(.tag, browser.facets).map(\.label).joined(separator: ", "))
                                        .foregroundStyle(Theme.amber).lineLimit(1)
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
                                }
                                .frame(minHeight: 52)
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .foregroundStyle(Theme.plasterBright)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
            }
            .background(Theme.black)
            .safeAreaInset(edge: .bottom, spacing: 0) { showBar }
            .navigationTitle(L("Szűrők"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if browser.filter.count > 0 {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(L("Törlés")) { browser.filter.clear(); Haptic.select.play() }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Label(L("Bezárás"), systemImage: "xmark") }
                }
            }
            .navigationDestination(for: LibraryFilter.Field.self) { field in
                LibraryFilterChecklist(browser: browser, field: field)
                    .background(Theme.black)
                    .safeAreaInset(edge: .bottom, spacing: 0) { showBar }
                    .navigationTitle(field.label)
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        .presentationBackground(Theme.black)
        .presentationDragIndicator(.visible)
    }

    /// Each page of the sheet holds it itself: set on the NavigationStack it would cover the last rows.
    private var showBar: some View {
        Button { dismiss() } label: {
            Text(browser.showText)
                .font(.headline).monospacedDigit()
                .foregroundStyle(Theme.amberInk)
                .opacity(browser.loading ? 0.6 : 1)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Theme.amber, in: .capsule)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .background(Theme.black)
    }

    private func section(_ field: LibraryFilter.Field) -> some View {
        let options = options(field)
        return VStack(alignment: .leading, spacing: 4) {
            Text(field == .genre ? L("Műfaj") : field.label).font(.headline).foregroundStyle(Theme.plasterBright)
                .accessibilityAddTraits(.isHeader)
            // the chips' tap areas touch, so the rows need no room between them
            WrapLayout(spacing: 8, lineSpacing: 0) {
                ForEach(options) { o in
                    let on = browser.filter.contains(o.choice)
                    Button { browser.filter.toggle(o.choice); Haptic.select.play() } label: {
                        // "no matter" is no filter, so it never lights up
                        FilterChip(text: o.isAny ? L("Mindegy") : text(o), on: on && !o.isAny, menu: false, check: on && o.isAny, logo: o.logo)
                            .tapArea()
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
                if field == .genre, browser.filter.options(.genre, browser.facets).count > options.count {
                    NavigationLink(value: LibraryFilter.Field.genre) {
                        FilterChip(text: L("Összes műfaj"), on: false, menu: false, icon: "ellipsis").tapArea()
                    }
                    .buttonStyle(.plain)
                }
            }
            if field == .streaming, let region = browser.facets?.region?.nilWhenEmpty { LibraryRegionNote(region: region) }
        }
    }

    private func text(_ o: LibraryFilter.Option) -> String { o.count.map { "\(o.label)  \($0)" } ?? o.label }

    /// The most common genres, with the picked ones among them wherever they stand.
    private func options(_ field: LibraryFilter.Field) -> [LibraryFilter.Option] {
        let all = browser.filter.options(field, browser.facets)
        guard field == .genre, all.count > genresShown + 1 else { return all }
        let top = Set(all.sorted { ($0.count ?? 0) > ($1.count ?? 0) }.prefix(genresShown).map(\.choice))
        return all.filter { top.contains($0.choice) || browser.filter.contains($0.choice) }
    }
}
