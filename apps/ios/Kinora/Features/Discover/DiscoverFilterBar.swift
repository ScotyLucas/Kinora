import SwiftUI
import KinoraKit

/// The Felfedezés filters, the same as on the web page: sort, streaming services, genre, year, rating,
/// original language, country of origin and "only what I don't have". A row of chips that scrolls
/// sideways on a phone; each chip opens a menu.
struct DiscoverFilterBar: View {
    @Binding var filter: DiscoverFilter
    @Binding var onlyNew: Bool
    var options: DiscoverOptions?
    var series: Bool
    /// A service picked from a title's "where to watch" that is not one of the big four.
    var extra: [WatchProvider] = []
    @Environment(\.metrics) private var metrics
    @Environment(AppModel.self) private var model
    @State private var searchingTags = false

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                // what matters most comes first, so nothing in use hides past the edge of a phone:
                // the way out of the filters, the chosen tags, the order and the profile's "hide what I have"
                if !filter.isEmpty {
                    Button {
                        // the hiding is a preference of the profile, not a filter: it stays
                        filter = DiscoverFilter(); Haptic.select.play()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.muted)
                            .frame(width: 34, height: 34)
                            .background(Circle().fill(Theme.raised))
                            .overlay { Circle().strokeBorder(Theme.rule) }
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L("Szűrők törlése"))
                    .transition(.opacity.combined(with: .scale))
                }
                ForEach(filter.tags, id: \.self) { t in
                    Button { filter.tags.removeAll { $0 == t }; Haptic.select.play() } label: {
                        FilterChip(text: Self.label(t), on: true, menu: false, remove: true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L("{0} eltávolítása a szűrőkből", Self.label(t)))
                }
                sortMenu
                Button { onlyNew.toggle(); Haptic.select.play() } label: {
                    FilterChip(text: L("Elrejtem, ami megvan vagy láttam"), on: onlyNew, menu: false, check: onlyNew)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(onlyNew ? .isSelected : [])
                servicesMenu
                genreMenu
                yearMenu
                ratingMenu
                languageMenu
                countryMenu
                runtimeMenu
                votesMenu
                if series { statusMenu }
                Button { searchingTags = true } label: {
                    FilterChip(text: L("Kulcsszó vagy stúdió…"), on: false, menu: false, icon: "magnifyingglass")
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, metrics.gutter)
        }
        .animation(.easeOut(duration: 0.15), value: filter)
        .sheet(isPresented: $searchingTags) {
            TagSearchSheet { t in filter.add(t); Haptic.select.play() }
                .environment(model).environment(\.locale, Language.shared.locale)
        }
    }

    // MARK: - menus

    private var sortMenu: some View {
        Menu {
            Picker(L("Rendezés:"), selection: $filter.sort) {
                ForEach(DiscoverFilter.Sort.all(series: series), id: \.self) { Text(Self.label($0)).tag($0) }
            }
        } label: {
            FilterChip(text: L("Rendezés:") + " " + Self.label(filter.sort), on: filter.sort != .popular)
        }
        .chipMenu()
    }

    /// The big four of the region, plus any other service the filter holds.
    private var services: [WatchProvider] {
        var list = options?.bigProviders ?? []
        for id in filter.providers.sorted() where !list.contains(where: { $0.id == id }) {
            if let p = (options?.providers ?? []).first(where: { $0.id == id }) ?? extra.first(where: { $0.id == id }) { list.append(p) }
        }
        return list
    }

    @ViewBuilder private var servicesMenu: some View {
        let list = services
        if !list.isEmpty {
            let chosen = list.filter { filter.providers.contains($0.id) }
            Menu {
                Section(options?.region.map { L("A streaming-kínálat országa: {0}", Self.region($0)) } ?? "") {
                    ForEach(list) { p in
                        Toggle(BigProvider.label(for: p), isOn: Binding(
                            get: { filter.providers.contains(p.id) },
                            set: { on in if on { filter.providers.insert(p.id) } else { filter.providers.remove(p.id) } }))
                    }
                }
            } label: {
                FilterChip(text: chosen.isEmpty ? L("Streaming")
                           : chosen.count == 1 ? BigProvider.label(for: chosen[0]) : L("Streaming · {0}", chosen.count),
                           on: !chosen.isEmpty, logo: chosen.count == 1 ? chosen[0].logo : nil)
            }
            .chipMenu()
        }
    }

    @ViewBuilder private var genreMenu: some View {
        let genres = options?.genres(series: series) ?? []
        if !genres.isEmpty {
            Menu {
                Picker(L("Műfajok"), selection: $filter.genre) {
                    Text(L("Minden műfaj")).tag(Int?.none)
                    ForEach(genres) { Text($0.name).tag(Int?.some($0.id)) }
                }
            } label: {
                FilterChip(text: genres.first { $0.id == filter.genre }?.name ?? L("Minden műfaj"), on: filter.genre != nil)
            }
            .chipMenu()
        }
    }

    private var yearMenu: some View {
        Menu {
            Picker(L("Év"), selection: $filter.years) {
                ForEach(DiscoverFilter.Years.all, id: \.self) { Text(Self.label($0)).tag($0) }
            }
        } label: {
            FilterChip(text: Self.label(filter.years), on: filter.years != .any)
        }
        .chipMenu()
    }

    private var ratingMenu: some View {
        Menu {
            Picker(L("Min. értékelés"), selection: $filter.minRating) {
                Text(L("Bármilyen értékelés")).tag(Int?.none)
                ForEach(DiscoverFilter.ratings, id: \.self) { Text("★ \($0)+").tag(Int?.some($0)) }
            }
        } label: {
            FilterChip(text: filter.minRating.map { "★ \($0)+" } ?? L("Bármilyen értékelés"), on: filter.minRating != nil)
        }
        .chipMenu()
    }

    private var languageMenu: some View {
        Menu {
            Picker(L("Eredeti nyelv"), selection: $filter.language) {
                Text(L("Bármilyen nyelv")).tag(String?.none)
                ForEach(DiscoverFilter.languages, id: \.self) { Text(Self.language($0)).tag(String?.some($0)) }
            }
        } label: {
            FilterChip(text: filter.language.map(Self.language) ?? L("Bármilyen nyelv"), on: filter.language != nil)
        }
        .chipMenu()
    }

    private var runtimeMenu: some View {
        Menu {
            Picker(series ? L("Epizód") : L("Hossz"), selection: $filter.runtime) {
                Text(L("Bármilyen hossz")).tag(DiscoverFilter.Runtime?.none)
                ForEach(DiscoverFilter.Runtime.all(series: series), id: \.self) { Text(label($0)).tag(DiscoverFilter.Runtime?.some($0)) }
            }
        } label: {
            FilterChip(text: filter.runtime.map(label) ?? L("Bármilyen hossz"), on: filter.runtime != nil)
        }
        .chipMenu()
    }

    private func label(_ r: DiscoverFilter.Runtime) -> String {
        let x = r.range(series: series)
        let text = x.min == 0 ? L("{0} percig", x.max) : x.max == 0 ? L("{0} perc fölött", x.min) : L("{0}–{1} perc", x.min, x.max)
        return series ? L("Epizód") + ": " + text : text
    }

    private var votesMenu: some View {
        Menu {
            Picker(L("Ismertség"), selection: $filter.minVotes) {
                Text(L("Bármilyen ismertség")).tag(Int?.none)
                ForEach(DiscoverFilter.voteSteps, id: \.self) { Text(Self.votes($0)).tag(Int?.some($0)) }
            }
        } label: {
            FilterChip(text: filter.minVotes.map(Self.votes) ?? L("Bármilyen ismertség"), on: filter.minVotes != nil)
        }
        .chipMenu()
    }

    static func votes(_ n: Int) -> String { L("Legalább {0} szavazat", n.formatted(.number.locale(Language.shared.locale))) }

    private var statusMenu: some View {
        Menu {
            Picker(L("Állapot"), selection: $filter.status) {
                Text(L("Bármilyen állapot")).tag(DiscoverFilter.Status?.none)
                ForEach(DiscoverFilter.Status.allCases, id: \.self) { Text(Self.label($0)).tag(DiscoverFilter.Status?.some($0)) }
            }
        } label: {
            FilterChip(text: filter.status.map(Self.label) ?? L("Bármilyen állapot"), on: filter.status != nil)
        }
        .chipMenu()
    }

    static func label(_ s: DiscoverFilter.Status) -> String {
        switch s {
        case .running: L("Még fut")
        case .ended: L("Befejeződött")
        case .canceled: L("Elkaszálták")
        case .coming: L("Készül")
        }
    }

    static func label(_ t: DiscoverFilter.Tag) -> String {
        switch t.kind {
        case .noKeyword: L("{0} nélkül", t.name)
        default: t.name
        }
    }

    /// Hungary first, then the rest by name.
    private var countries: [(code: String, name: String)] {
        DiscoverFilter.countries.map { ($0, Self.region($0)) }.sorted {
            $0.code == "HU" ? true : $1.code == "HU" ? false : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
    }

    private var countryMenu: some View {
        Menu {
            Picker(L("Ország"), selection: $filter.country) {
                Text(L("Bármely ország")).tag(String?.none)
                Section(L("Csak innen")) {
                    ForEach(countries, id: \.code) { Text($0.name).tag(String?.some($0.code)) }
                }
                Section(L("Kivéve")) {
                    ForEach(countries, id: \.code) { Text(L("{0} nélkül", $0.name)).tag(String?.some("!" + $0.code)) }
                }
            }
        } label: {
            FilterChip(text: countryLabel, on: filter.country != nil)
        }
        .chipMenu()
    }

    private var countryLabel: String {
        guard let c = filter.country else { return L("Bármely ország") }
        return c.hasPrefix("!") ? L("{0} nélkül", Self.region(String(c.dropFirst()))) : Self.region(c)
    }

    // MARK: - labels

    static func label(_ s: DiscoverFilter.Sort) -> String {
        switch s {
        case .popular: L("Népszerű")
        case .new: L("Legújabb")
        case .old: L("Legrégebbi")
        case .top: L("Legjobbra értékelt")
        case .votes: L("Legtöbb szavazat")
        case .title: L("Cím szerint")
        case .revenue: L("Legnagyobb bevétel")
        }
    }

    static func label(_ y: DiscoverFilter.Years) -> String {
        switch y {
        case .any: L("Bármikor")
        case .thisYear: L("Idei")
        case .recent: L("Az elmúlt 3 év")
        case .decade(let d): "\(d)–\(d + 9)"
        case .older: L("1980 előtt")
        }
    }

    static func language(_ code: String) -> String {
        Language.shared.locale.localizedString(forLanguageCode: code)?.capitalized(with: Language.shared.locale) ?? code.uppercased()
    }

    static func region(_ code: String) -> String {
        Language.shared.locale.localizedString(forRegionCode: code) ?? code.uppercased()
    }
}

/// One chip of the filter bar: amber when the filter is set.
struct FilterChip: View {
    var text: String
    var on: Bool
    var menu = true
    var check = false
    var logo: String?
    /// Tapping it takes it away (a keyword or studio of the filter).
    var remove = false
    var icon: String?

    var body: some View {
        HStack(spacing: 6) {
            if check { Image(systemName: "checkmark").font(.caption.weight(.bold)) }
            if let icon { Image(systemName: icon).font(.caption.weight(.bold)) }
            if let logo, let url = URL(string: logo) {
                AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                    .frame(width: 18, height: 18)
                    .clipShape(.rect(cornerRadius: 4))
                    .accessibilityHidden(true)
            }
            Text(text).lineLimit(1)
            if menu { Image(systemName: "chevron.down").font(.caption2.weight(.bold)).opacity(0.8) }
            if remove { Image(systemName: "xmark").font(.caption2.weight(.bold)).opacity(0.8) }
        }
        .font(.subheadline.weight(.medium))
        .foregroundStyle(on ? Theme.amberInk : Theme.plaster)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(on ? Theme.amber : Theme.raised, in: .capsule)
        .overlay { Capsule().strokeBorder(on ? Color.clear : Theme.rule) }
        .contentShape(.capsule)
    }
}

private extension View {
    /// A menu drawn as its chip alone (no system button chrome, also on the Mac).
    func chipMenu() -> some View {
        menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
    }
}

/// Finds a TMDB keyword or studio by name for the filters; a keyword can also be left out.
struct TagSearchSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var add: (DiscoverFilter.Tag) -> Void

    @State private var query = ""
    @State private var keywords: [DiscoverTag] = []
    @State private var studios: [DiscoverTag] = []
    @State private var searched = false

    var body: some View {
        NavigationStack {
            List {
                if !keywords.isEmpty {
                    Section(L("Kulcsszavak")) {
                        ForEach(keywords) { k in
                            HStack {
                                Button { pick(.init(kind: .keyword, id: k.id, name: k.name)) } label: {
                                    Text(k.name).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
                                }
                                .buttonStyle(.plain)
                                Button(L("Kizárom")) { pick(.init(kind: .noKeyword, id: k.id, name: k.name)) }
                                    .font(.subheadline)
                                    .buttonStyle(.bordered)
                                    .accessibilityLabel(L("{0} nélkül", k.name))
                            }
                        }
                    }
                }
                if !studios.isEmpty {
                    Section(L("Stúdiók")) {
                        ForEach(studios) { st in
                            Button { pick(.init(kind: .studio, id: st.id, name: st.name)) } label: {
                                HStack(spacing: 10) {
                                    AsyncImage(url: st.logo.flatMap(URL.init(string:))) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                                        .frame(width: 40, height: 20)
                                        .accessibilityHidden(true)
                                    Text(st.name).frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .overlay {
                if searched && keywords.isEmpty && studios.isEmpty {
                    ContentUnavailableView.search(text: query)
                } else if !searched {
                    ContentUnavailableView(L("Kulcsszó vagy stúdió…"), systemImage: "tag",
                                           description: Text(L("A kulcsszavak angolul vannak, például: christmas.")))
                }
            }
            .scrollContentBackground(.hidden)
            .kinoraScreen()
            .navigationTitle(L("Kulcsszó vagy stúdió…"))
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Kulcsszó vagy stúdió…"))
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(L("Bezárás")) { dismiss() } } }
            .task(id: query) { await search() }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Theme.black)
        .macSheet(width: 520, height: 560)
    }

    private func pick(_ t: DiscoverFilter.Tag) { add(t); dismiss() }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { keywords = []; studios = []; searched = false; return }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        async let k = try? model.api { try await $0.discoverTags(q, studios: false) }
        async let s = try? model.api { try await $0.discoverTags(q, studios: true) }
        let (kw, st) = await (k, s)
        guard !Task.isCancelled else { return }
        keywords = kw ?? []; studios = st ?? []; searched = true
    }
}
