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

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                sortMenu
                servicesMenu
                genreMenu
                yearMenu
                ratingMenu
                languageMenu
                countryMenu
                Button { onlyNew.toggle(); Haptic.select.play() } label: {
                    FilterChip(text: L("Csak ami még nincs meg"), on: onlyNew, menu: false, check: onlyNew)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(onlyNew ? .isSelected : [])
                if !filter.isEmpty || onlyNew {
                    Button {
                        filter = DiscoverFilter(); onlyNew = false; Haptic.select.play()
                    } label: {
                        Label(L("Szűrők törlése"), systemImage: "xmark")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Theme.muted)
                            .padding(.horizontal, 8).padding(.vertical, 7)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, metrics.gutter)
        }
        .animation(.easeOut(duration: 0.15), value: filter)
    }

    // MARK: - menus

    private var sortMenu: some View {
        Menu {
            Picker(L("Rendezés:"), selection: $filter.sort) {
                ForEach(DiscoverFilter.Sort.allCases, id: \.self) { Text(Self.label($0)).tag($0) }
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
        case .top: L("Legjobbra értékelt")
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

    var body: some View {
        HStack(spacing: 6) {
            if check { Image(systemName: "checkmark").font(.caption.weight(.bold)) }
            if let logo, let url = URL(string: logo) {
                AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                    .frame(width: 18, height: 18)
                    .clipShape(.rect(cornerRadius: 4))
                    .accessibilityHidden(true)
            }
            Text(text).lineLimit(1)
            if menu { Image(systemName: "chevron.down").font(.caption2.weight(.bold)).opacity(0.8) }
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
