import HomeKit
import Observation
import KinoraKit

/// Runs a Home app scene when playback starts, pauses or stops ("Movie night": lights off).
/// The scenes are picked in Settings and kept on this device only. Each one may be limited to the dark (or light)
/// part of the day, like the Home app's Sunset/Sunrise condition: the sun times are worked out on the device for
/// the place set here.
@MainActor @Observable
final class HomeScenes: NSObject, HMHomeManagerDelegate {
    static let shared = HomeScenes()

    enum Moment: String, CaseIterable, Identifiable {
        case start, pause, stop
        var id: String { rawValue }
        var label: String {
            switch self {
            case .start: L("Lejátszás indul")
            case .pause: L("Szünet")
            case .stop: L("Lejátszás vége")
            }
        }
    }

    struct Scene: Hashable, Identifiable {
        let id: UUID
        let name: String
        let home: String
    }

    /// Every scene of every home, once the Home data has loaded.
    private(set) var scenes: [Scene] = []
    private(set) var loaded = false
    /// The user turned down Home access in iOS Settings.
    private(set) var denied = false

    private var manager: HMHomeManager?
    private var pauseTask: Task<Void, Never>?
    private var stopTask: Task<Void, Never>?
    /// Set once the start scene ran, so a pause or stop scene only follows a real start.
    private var dimmed = false

    private static func key(_ m: Moment) -> String { "kinora.homeScene.\(m.rawValue)" }
    private static func conditionKey(_ m: Moment) -> String { "kinora.homeScene.\(m.rawValue).when" }
    private static let cityKey = "kinora.sun.city"
    private static let deviceKey = "kinora.sun.device"

    // The settings are kept in UserDefaults and mirrored here, so the screens showing them follow every change.
    private var sceneIDs: [Moment: UUID] = HomeScenes.load { UserDefaults.standard.string(forKey: HomeScenes.key($0)).flatMap(UUID.init) }
    private var conditions: [Moment: DaylightCondition] = HomeScenes.load {
        UserDefaults.standard.data(forKey: HomeScenes.conditionKey($0)).flatMap { try? JSONDecoder().decode(DaylightCondition.self, from: $0) }
    }

    private static func load<T>(_ read: (Moment) -> T?) -> [Moment: T] {
        Dictionary(uniqueKeysWithValues: Moment.allCases.compactMap { m in read(m).map { (m, $0) } })
    }

    func scene(for moment: Moment) -> UUID? { sceneIDs[moment] }

    func setScene(_ id: UUID?, for moment: Moment) {
        sceneIDs[moment] = id
        UserDefaults.standard.set(id?.uuidString, forKey: Self.key(moment))
        if id != nil { connect() }
    }

    private var anyScene: Bool { !sceneIDs.isEmpty }

    // MARK: - only when it's dark

    func condition(for moment: Moment) -> DaylightCondition { conditions[moment] ?? .always }

    func setCondition(_ condition: DaylightCondition, for moment: Moment) {
        conditions[moment] = condition == .always ? nil : condition
        UserDefaults.standard.set(condition == .always ? nil : try? JSONEncoder().encode(condition), forKey: Self.conditionKey(moment))
    }

    /// Where the sun times come from.
    enum PlaceSource { case device, city, timeZone, estimated }

    /// The city picked in Settings; nil: automatic (this device's location, else its time zone).
    var city: String? = UserDefaults.standard.string(forKey: HomeScenes.cityKey) {
        didSet { UserDefaults.standard.set(city, forKey: Self.cityKey) }
    }

    /// This device's location, last found (rounded to about a kilometre); kept for when it can't be found again.
    var deviceLocation: SunPlace? = UserDefaults.standard.data(forKey: HomeScenes.deviceKey)
        .flatMap { try? JSONDecoder().decode(SunPlace.self, from: $0) } {
        didSet { UserDefaults.standard.set(deviceLocation.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.deviceKey) }
    }

    /// The place the sun times are worked out for.
    var place: (place: SunPlace, source: PlaceSource) {
        if let city, let p = SunPlace.cities.first(where: { $0.name == city }) { return (p, .city) }
        if let d = deviceLocation { return (d, .device) }
        let tz = SunPlace.forTimeZone(.current)
        return (tz.place, tz.estimated ? .estimated : .timeZone)
    }

    /// Whether the moment's scene may run now, by its condition.
    func allowed(_ moment: Moment, at date: Date = Date()) -> Bool {
        condition(for: moment).allows(at: date, place: place.place)
    }

    /// Reads the homes; asks for Home access the first time. Only called once the user
    /// opens the setting or has already picked a scene, so nobody is asked out of the blue.
    func connect() {
        guard manager == nil else { return }
        let m = HMHomeManager()
        m.delegate = self
        manager = m
    }

    /// At launch: get the home data ready if scenes are set, so the first play is quick.
    func warmUp() {
        if anyScene { connect() }
    }

    // MARK: - playback events

    func playing() {
        pauseTask?.cancel()
        stopTask?.cancel()
        // Resuming after the pause scene: run the start scene again; mid-play ticks do nothing.
        guard !dimmed || pausedSceneRan else { return }
        pausedSceneRan = false
        dimmed = true
        run(.start)
    }

    private var pausedSceneRan = false

    /// A few seconds' grace: seeking and buffering also stop the picture briefly.
    func paused() {
        guard dimmed, !pausedSceneRan else { return }
        pauseTask?.cancel()
        pauseTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            pausedSceneRan = true
            run(.pause)
            pauseTask = nil
        }
    }

    /// The player closed. Waits a moment: the next episode opens a new player straight away.
    func stopped() {
        pauseTask?.cancel()
        pauseTask = nil
        guard dimmed else { return }
        stopTask = Task {
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            dimmed = false
            pausedSceneRan = false
            run(.stop)
        }
    }

    private func run(_ moment: Moment) {
        guard let id = scene(for: moment), allowed(moment) else { return }
        connect()
        guard let manager, let (home, set) = find(id, in: manager) else { return }
        home.executeActionSet(set) { _ in }
    }

    private func find(_ id: UUID, in manager: HMHomeManager) -> (HMHome, HMActionSet)? {
        for home in manager.homes {
            if let set = home.actionSets.first(where: { $0.uniqueIdentifier == id }) { return (home, set) }
        }
        return nil
    }

    // MARK: - HMHomeManagerDelegate

    nonisolated func homeManagerDidUpdateHomes(_ manager: HMHomeManager) {
        Task { @MainActor in self.refresh(manager) }
    }

    nonisolated func homeManager(_ manager: HMHomeManager, didUpdate status: HMHomeManagerAuthorizationStatus) {
        Task { @MainActor in self.refresh(manager) }
    }

    private func refresh(_ manager: HMHomeManager) {
        denied = manager.authorizationStatus.contains(.determined) && !manager.authorizationStatus.contains(.authorized)
        scenes = manager.homes.flatMap { home in
            home.actionSets.map { Scene(id: $0.uniqueIdentifier, name: $0.name, home: home.name) }
        }
        .sorted { ($0.home, $0.name) < ($1.home, $1.name) }
        loaded = true
    }
}

// MARK: - texts of the daylight condition (Apple TV, iPhone, Mac)

extension DaylightCondition.Rule {
    var label: String {
        switch self {
        case .always: L("Bármikor")
        case .dark: L("Csak ha sötét van")
        case .light: L("Csak ha világos van")
        }
    }

    var icon: String {
        switch self {
        case .always: "clock"
        case .dark: "moon.stars.fill"
        case .light: "sun.max.fill"
        }
    }

    /// Dark counts from sunset + offset: "30 perccel napnyugta előtt". Light counts from sunrise − offset, so the
    /// same offset reads the other way round there: −30 is "30 perccel napkelte után".
    func offsetLabel(_ m: Int) -> String {
        if self == .dark {
            if m == 0 { return L("Napnyugtakor") }
            return m < 0 ? L("{0} perccel napnyugta előtt", -m) : L("{0} perccel napnyugta után", m)
        }
        if m == 0 { return L("Napkeltekor") }
        return m < 0 ? L("{0} perccel napkelte után", -m) : L("{0} perccel napkelte előtt", m)
    }
}

extension HomeScenes {
    /// "Mozi · csak sötétben", or "Semmi".
    func summary(_ moment: Moment) -> String {
        guard let id = scene(for: moment) else { return L("Semmi") }
        let name = scenes.first { $0.id == id }?.name ?? "–"
        switch condition(for: moment).rule {
        case .always: return name
        case .dark: return "\(name) · \(L("csak sötétben"))"
        case .light: return "\(name) · \(L("csak világosban"))"
        }
    }

    /// The part of today a scene may run in with this rule and offset: "15:23 – 07:56".
    func window(_ rule: DaylightCondition.Rule, offset m: Int) -> String? {
        let today = SunTimes.today(place: place.place)
        guard let rise = today.sunrise, let set = today.sunset else { return nil }
        let shift = Double(m) * 60
        let dusk = Self.clock(set.addingTimeInterval(shift)), dawn = Self.clock(rise.addingTimeInterval(-shift))
        return rule == .dark ? "\(dusk) – \(dawn)" : "\(dawn) – \(dusk)"
    }

    /// "Budapest · időzóna alapján", "ez az Apple TV (47,50°, 19,04°)"…
    static func placeLabel(_ place: (place: SunPlace, source: PlaceSource)) -> String {
        let p = place.place
        switch place.source {
        case .city: return p.name
        case .device:
            let f = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(2)).locale(Language.shared.locale)
            return L("ez az Apple TV ({0}°, {1}°)", p.latitude.formatted(f), p.longitude.formatted(f))
        case .timeZone: return L("{0} · időzóna alapján", p.name)
        case .estimated: return L("{0} · becsült, időzóna alapján", p.name)
        }
    }

    /// What "automatic" uses: the Apple TV's location once found, else the time zone's city.
    var automaticSource: String {
        if let d = deviceLocation { let t = Self.placeLabel((d, .device)); return t.prefix(1).uppercased() + t.dropFirst() }
        let tz = SunPlace.forTimeZone(.current)
        return Self.placeLabel((tz.place, tz.estimated ? .estimated : .timeZone))
    }

    /// 16:23 in the app's language.
    static func clock(_ date: Date) -> String {
        date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(Language.shared.locale))
    }
}
