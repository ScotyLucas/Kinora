import SwiftUI
import KinoraKit

/// Settings → Otthon-jelenetek: which Home app scene runs at the start, pause and end of playback,
/// and whether only when it's dark (or light) outside.
struct HomeScenesView: View {
    @State private var homes = HomeScenes.shared

    var body: some View {
        Form {
            if homes.denied {
                Section {
                    Text(L("A Kinora nem férhet hozzá az Otthonhoz. Engedélyezd a Beállítások → Kinora → Otthon kapcsolóval."))
                        .foregroundStyle(Theme.muted)
                }
                .listRowBackground(Theme.panel)
            } else if !homes.loaded {
                Section { ProgressView().frame(maxWidth: .infinity) }
                    .listRowBackground(Theme.panel)
            } else if homes.scenes.isEmpty {
                Section {
                    Text(L("Még nincs jeleneted. Az Otthon appban hozz létre egyet (például „Mozi”: lámpák le, TV be), aztán itt kiválaszthatod."))
                        .foregroundStyle(Theme.muted)
                }
                .listRowBackground(Theme.panel)
            } else {
                SunSection()
                ForEach(HomeScenes.Moment.allCases) { moment in
                    MomentSection(moment: moment, last: moment == HomeScenes.Moment.allCases.last)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.black)
        .navigationTitle(L("Otthon-jelenetek"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { homes.connect() }
    }
}

/// One moment: its scene, and when it may run.
private struct MomentSection: View {
    @State private var homes = HomeScenes.shared
    var moment: HomeScenes.Moment
    var last: Bool

    private var condition: DaylightCondition { homes.condition(for: moment) }
    private var multipleHomes: Bool { Set(homes.scenes.map(\.home)).count > 1 }

    var body: some View {
        Section {
            Picker(L("Jelenet"), selection: Binding(get: { homes.scene(for: moment) },
                                                   set: { homes.setScene($0, for: moment) })) {
                Text(L("Semmi")).tag(UUID?.none)
                ForEach(homes.scenes) { scene in
                    Text(multipleHomes ? "\(scene.name) · \(scene.home)" : scene.name).tag(UUID?.some(scene.id))
                }
            }
            if homes.scene(for: moment) != nil {
                Picker(L("Mikor fusson?"), selection: Binding(get: { condition.rule }, set: { rule in
                    var c = condition
                    c.rule = rule
                    homes.setCondition(c, for: moment)
                })) {
                    ForEach([DaylightCondition.Rule.always, .dark, .light], id: \.self) { rule in
                        Label(rule.label, systemImage: rule.icon).tag(rule)
                    }
                }
                if condition.rule != .always {
                    NavigationLink { OffsetView(moment: moment) } label: {
                        TitledValue(title: offsetTitle(condition.rule), value: condition.rule.offsetLabel(condition.offset))
                    }
                }
            }
        } header: {
            Text(moment.label)
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                if homes.scene(for: moment) != nil, condition.rule != .always,
                   let w = homes.window(condition.rule, offset: condition.offset) {
                    Text(L("Ma ekkor futhat: {0}", w))
                }
                if last {
                    Text(L("A szünet jelenete pár másodperc után fut le, hogy egy tekerés ne kapcsolja fel a lámpákat. Részek között, automatikus továbblépésnél nem fut semmi. Csak ezen a készüléken érvényes."))
                }
            }
        }
        .listRowBackground(Theme.panel)
    }
}

private func offsetTitle(_ rule: DaylightCondition.Rule) -> String {
    rule == .dark ? L("Mikortól számít sötétnek?") : L("Mikortól számít világosnak?")
}

/// A row whose title is too long to share a line with its value: the value goes under it.
private struct TitledValue: View {
    var title: String
    var value: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
            Text(value).font(.subheadline).foregroundStyle(Theme.amber)
        }
    }
}

/// How long before or after sunset (sunrise) it counts as dark (light), each with today's window.
private struct OffsetView: View {
    @State private var homes = HomeScenes.shared
    var moment: HomeScenes.Moment

    var body: some View {
        let condition = homes.condition(for: moment)
        Form {
            Section {
                ForEach(DaylightCondition.offsets, id: \.self) { m in
                    Button {
                        var c = condition
                        c.offset = m
                        homes.setCondition(c, for: moment)
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(condition.rule.offsetLabel(m)).foregroundStyle(Theme.plasterBright)
                                if let w = homes.window(condition.rule, offset: m) {
                                    Text(w).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted)
                                }
                            }
                            Spacer()
                            if condition.offset == m { Image(systemName: "checkmark").foregroundStyle(Theme.amber) }
                        }
                    }
                }
            } footer: {
                Text(L("Hely: {0}", HomeScenes.placeLabel(homes.place)))
            }
            .listRowBackground(Theme.panel)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.black)
        .navigationTitle(offsetTitle(condition.rule))
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Today's sunrise and sunset at the chosen place, and the place.
private struct SunSection: View {
    @State private var homes = HomeScenes.shared
    @State private var now = Date()

    var body: some View {
        let place = homes.place
        let today = SunTimes.today(place: place.place)
        let dark = SunTimes.isDark(at: now, place: place.place)
        Section {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 28) {
                    sunTime(L("Napkelte"), today.sunrise, icon: "sunrise.fill")
                    sunTime(L("Napnyugta"), today.sunset, icon: "sunset.fill")
                }
                Label(dark ? L("Most sötét van") : L("Most világos van"), systemImage: dark ? "moon.stars.fill" : "sun.max.fill")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
            .padding(.vertical, 4)
            NavigationLink { SunPlaceView() } label: {
                TitledValue(title: L("Hely a napnyugtához"), value: HomeScenes.placeLabel(place))
            }
        }
        .listRowBackground(Theme.panel)
        .task {
            // "dark now" and the times move on while the page is open
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                now = Date()
            }
        }
    }

    private func sunTime(_ title: String, _ date: Date?, icon: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon).symbolRenderingMode(.multicolor).font(.title2)
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(.caption).foregroundStyle(Theme.muted)
                Text(date.map(HomeScenes.clock) ?? "–").font(.headline.monospacedDigit())
            }
        }
        .fixedSize()
        .accessibilityElement(children: .combine)
    }
}

/// Where the sun times are worked out for: the time zone's city, or a city picked here.
private struct SunPlaceView: View {
    @State private var homes = HomeScenes.shared

    var body: some View {
        Form {
            Section {
                row(L("Automatikus"), detail: homes.automaticSource, icon: "clock", selected: homes.city == nil) { homes.city = nil }
            } footer: {
                Text(L("A napnyugtát és a napkeltét a Kinora a készüléken számolja ki, internet nélkül. Elég a város: néhány kilométer egy-két perc eltérést jelent."))
            }
            .listRowBackground(Theme.panel)
            Section(L("Város")) {
                ForEach(SunPlace.cities) { city in
                    row(city.name, icon: "building.2", selected: homes.city == city.name) { homes.city = city.name }
                }
            }
            .listRowBackground(Theme.panel)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.black)
        .navigationTitle(L("Hely a napnyugtához"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ title: String, detail: String? = nil, icon: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).foregroundStyle(Theme.plasterBright)
                        if let detail { Text(detail).font(.footnote).foregroundStyle(Theme.muted) }
                    }
                } icon: { Image(systemName: icon).foregroundStyle(Theme.amber) }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(Theme.amber) }
            }
        }
    }
}
