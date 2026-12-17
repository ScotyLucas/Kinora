import Foundation

// Sunrise and sunset for a place, worked out on the device without the internet (the NOAA solar calculator's
// formulas), and the "only when it's dark" condition of the Home scenes, like the Sunset/Sunrise condition of the
// Home app's automations.

/// A place on Earth the sun times are worked out for.
public struct SunPlace: Codable, Sendable, Hashable, Identifiable {
    public var name: String
    public var latitude: Double
    public var longitude: Double
    /// The IANA time zone the place is in, used to find the place from the device's zone.
    public var timeZone: String?
    public var id: String { name }

    public init(name: String, latitude: Double, longitude: Double, timeZone: String? = nil) {
        self.name = name; self.latitude = latitude; self.longitude = longitude; self.timeZone = timeZone
    }

    /// Cities to pick from when the device's location isn't known. The first city of a time zone stands for it.
    public static let cities: [SunPlace] = [
        .init(name: "Budapest", latitude: 47.498, longitude: 19.040, timeZone: "Europe/Budapest"),
        .init(name: "Debrecen", latitude: 47.531, longitude: 21.627, timeZone: "Europe/Budapest"),
        .init(name: "Győr", latitude: 47.687, longitude: 17.650, timeZone: "Europe/Budapest"),
        .init(name: "Miskolc", latitude: 48.103, longitude: 20.778, timeZone: "Europe/Budapest"),
        .init(name: "Pécs", latitude: 46.073, longitude: 18.233, timeZone: "Europe/Budapest"),
        .init(name: "Szeged", latitude: 46.253, longitude: 20.141, timeZone: "Europe/Budapest"),
        .init(name: "Bratislava", latitude: 48.149, longitude: 17.107, timeZone: "Europe/Bratislava"),
        .init(name: "Cluj-Napoca", latitude: 46.771, longitude: 23.624, timeZone: "Europe/Bucharest"),
        .init(name: "Bucureşti", latitude: 44.427, longitude: 26.103, timeZone: "Europe/Bucharest"),
        .init(name: "Novi Sad", latitude: 45.267, longitude: 19.833, timeZone: "Europe/Belgrade"),
        .init(name: "Wien", latitude: 48.208, longitude: 16.373, timeZone: "Europe/Vienna"),
        .init(name: "Graz", latitude: 47.071, longitude: 15.439, timeZone: "Europe/Vienna"),
        .init(name: "Berlin", latitude: 52.520, longitude: 13.405, timeZone: "Europe/Berlin"),
        .init(name: "Hamburg", latitude: 53.551, longitude: 9.993, timeZone: "Europe/Berlin"),
        .init(name: "Köln", latitude: 50.938, longitude: 6.960, timeZone: "Europe/Berlin"),
        .init(name: "Frankfurt am Main", latitude: 50.110, longitude: 8.682, timeZone: "Europe/Berlin"),
        .init(name: "München", latitude: 48.137, longitude: 11.575, timeZone: "Europe/Berlin"),
        .init(name: "Zürich", latitude: 47.377, longitude: 8.541, timeZone: "Europe/Zurich"),
        .init(name: "Praha", latitude: 50.075, longitude: 14.438, timeZone: "Europe/Prague"),
        .init(name: "Warszawa", latitude: 52.230, longitude: 21.012, timeZone: "Europe/Warsaw"),
        .init(name: "Ljubljana", latitude: 46.057, longitude: 14.506, timeZone: "Europe/Ljubljana"),
        .init(name: "Zagreb", latitude: 45.815, longitude: 15.982, timeZone: "Europe/Zagreb"),
        .init(name: "Amsterdam", latitude: 52.368, longitude: 4.904, timeZone: "Europe/Amsterdam"),
        .init(name: "Bruxelles", latitude: 50.850, longitude: 4.352, timeZone: "Europe/Brussels"),
        .init(name: "Paris", latitude: 48.857, longitude: 2.352, timeZone: "Europe/Paris"),
        .init(name: "London", latitude: 51.507, longitude: -0.128, timeZone: "Europe/London"),
        .init(name: "Dublin", latitude: 53.350, longitude: -6.260, timeZone: "Europe/Dublin"),
        .init(name: "Madrid", latitude: 40.417, longitude: -3.704, timeZone: "Europe/Madrid"),
        .init(name: "Roma", latitude: 41.903, longitude: 12.496, timeZone: "Europe/Rome"),
        .init(name: "København", latitude: 55.676, longitude: 12.568, timeZone: "Europe/Copenhagen"),
        .init(name: "Stockholm", latitude: 59.329, longitude: 18.069, timeZone: "Europe/Stockholm"),
        .init(name: "Oslo", latitude: 59.914, longitude: 10.752, timeZone: "Europe/Oslo"),
        .init(name: "Helsinki", latitude: 60.170, longitude: 24.938, timeZone: "Europe/Helsinki"),
        .init(name: "New York", latitude: 40.713, longitude: -74.006, timeZone: "America/New_York"),
        .init(name: "Chicago", latitude: 41.878, longitude: -87.630, timeZone: "America/Chicago"),
        .init(name: "Los Angeles", latitude: 34.052, longitude: -118.244, timeZone: "America/Los_Angeles"),
        .init(name: "Toronto", latitude: 43.653, longitude: -79.383, timeZone: "America/Toronto"),
        .init(name: "Sydney", latitude: -33.869, longitude: 151.209, timeZone: "Australia/Sydney"),
    ]

    /// The place standing for a time zone: a listed city of that zone or, failing that, a rough place on the
    /// zone's meridian (15° a hour) at a middle-European latitude. `estimated` is true for the latter.
    public static func forTimeZone(_ zone: TimeZone, at date: Date = Date()) -> (place: SunPlace, estimated: Bool) {
        if let city = cities.first(where: { $0.timeZone == zone.identifier }) { return (city, false) }
        let hours = Double(zone.secondsFromGMT(for: date) - Int(zone.daylightSavingTimeOffset(for: date))) / 3600
        let city = zone.identifier.split(separator: "/").last.map { $0.replacingOccurrences(of: "_", with: " ") } ?? zone.identifier
        return (SunPlace(name: city, latitude: 47.5, longitude: max(-180, min(180, hours * 15)), timeZone: zone.identifier), true)
    }
}

/// Sunrise and sunset by the NOAA solar calculator (accurate to about a minute between the polar circles).
public enum SunTimes {
    public enum Kind: Sendable { case sunrise, sunset }

    public struct Event: Sendable, Hashable {
        public var kind: Kind
        public var date: Date
    }

    /// What one UTC day brings: a sunrise and a sunset, or the sun staying up or down all day.
    enum Day {
        case events(sunrise: Date, sunset: Date)
        case allDay(dark: Bool)
    }

    private static func rad(_ d: Double) -> Double { d * .pi / 180 }
    private static func deg(_ r: Double) -> Double { r * 180 / .pi }

    /// Declination (degrees) and equation of time (minutes) at a Julian date.
    private static func sun(julian jd: Double) -> (declination: Double, eqTime: Double) {
        let t = (jd - 2451545) / 36525
        let l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)).truncatingRemainder(dividingBy: 360)
        let m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
        let e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
        let c = sin(rad(m)) * (1.914602 - t * (0.004817 + 0.000014 * t))
            + sin(rad(2 * m)) * (0.019993 - 0.000101 * t) + sin(rad(3 * m)) * 0.000289
        let omega = 125.04 - 1934.136 * t
        let lambda = l0 + c - 0.00569 - 0.00478 * sin(rad(omega))
        let obliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * cos(rad(omega))
        let declination = deg(asin(sin(rad(obliquity)) * sin(rad(lambda))))
        let y = pow(tan(rad(obliquity / 2)), 2)
        let eq = y * sin(2 * rad(l0)) - 2 * e * sin(rad(m)) + 4 * e * y * sin(rad(m)) * cos(2 * rad(l0))
            - 0.5 * y * y * sin(4 * rad(l0)) - 1.25 * e * e * sin(2 * rad(m))
        return (declination, 4 * deg(eq))
    }

    /// Minutes after UTC midnight of a sunrise or sunset; nil when the sun doesn't cross the horizon. Worked out
    /// twice, the second time with the sun's position at the first estimate.
    private static func minutes(_ kind: Kind, dayJulian jd0: Double, latitude: Double, longitude: Double) -> (Double?, darkAllDay: Bool) {
        var estimate = 720 - 4 * longitude
        for _ in 0..<2 {
            let s = sun(julian: jd0 + estimate / 1440)
            // the sun's upper edge on the horizon, with the atmosphere's refraction: 90.833°
            let cosH = cos(rad(90.833)) / (cos(rad(latitude)) * cos(rad(s.declination))) - tan(rad(latitude)) * tan(rad(s.declination))
            if cosH > 1 { return (nil, true) }
            if cosH < -1 { return (nil, false) }
            let h = deg(acos(cosH))
            let noon = 720 - 4 * longitude - s.eqTime
            estimate = kind == .sunrise ? noon - 4 * h : noon + 4 * h
        }
        return (estimate, false)
    }

    static func day(_ midnight: Date, latitude: Double, longitude: Double) -> Day {
        let jd0 = midnight.timeIntervalSince1970 / 86400 + 2440587.5
        let rise = minutes(.sunrise, dayJulian: jd0, latitude: latitude, longitude: longitude)
        let set = minutes(.sunset, dayJulian: jd0, latitude: latitude, longitude: longitude)
        guard let r = rise.0, let s = set.0 else { return .allDay(dark: rise.darkAllDay || set.darkAllDay) }
        return .events(sunrise: midnight.addingTimeInterval(r * 60), sunset: midnight.addingTimeInterval(s * 60))
    }

    private static var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    /// The sunrises and sunsets from `days` days before to `days` days after the UTC day of `date`, in order.
    public static func events(around date: Date, place: SunPlace, days: Int = 1) -> [Event] {
        let start = utc.startOfDay(for: date)
        var out: [Event] = []
        for d in -days...days {
            guard case .events(let r, let s) = day(start.addingTimeInterval(Double(d) * 86400), latitude: place.latitude, longitude: place.longitude) else { continue }
            out.append(Event(kind: .sunrise, date: r))
            out.append(Event(kind: .sunset, date: s))
        }
        return out.sorted { $0.date < $1.date }
    }

    /// The sunrise and the sunset of the calendar day of `date` (in `calendar`'s time zone); nil for one the day
    /// hasn't got (polar day or night).
    public static func today(_ date: Date = Date(), place: SunPlace, calendar: Calendar = .current) -> (sunrise: Date?, sunset: Date?) {
        guard let range = calendar.dateInterval(of: .day, for: date) else { return (nil, nil) }
        let todays = events(around: date, place: place).filter { range.contains($0.date) }
        return (todays.first { $0.kind == .sunrise }?.date, todays.first { $0.kind == .sunset }?.date)
    }

    /// Whether it counts as dark at `date`: after sunset + `offset` minutes and before sunrise − `offset` minutes.
    /// A negative offset widens the dark part (from 30 minutes before sunset to 30 minutes after sunrise), a positive
    /// one narrows it.
    public static func isDark(at date: Date, place: SunPlace, offset minutes: Int = 0) -> Bool {
        let shift = Double(minutes) * 60
        let shifted = events(around: date, place: place)
            .map { Event(kind: $0.kind, date: $0.date.addingTimeInterval($0.kind == .sunset ? shift : -shift)) }
            .sorted { $0.date < $1.date }
        let last = shifted.last { $0.date <= date }
        let next = shifted.first { $0.date > date }
        if let last, next != nil { return last.kind == .sunset }
        // near a polar day or night the window may hold no event on one side
        if case .allDay(let dark) = day(utc.startOfDay(for: date), latitude: place.latitude, longitude: place.longitude) { return dark }
        if let last { return last.kind == .sunset }
        return next?.kind == .sunrise
    }
}

/// When a Home scene may run: any time, or only when it's dark or light outside at the chosen place.
public struct DaylightCondition: Codable, Sendable, Hashable {
    public enum Rule: String, Codable, Sendable, CaseIterable, Identifiable {
        case always, dark, light
        public var id: String { rawValue }
    }

    public var rule: Rule
    /// Minutes added to sunset and taken from sunrise (negative: dark counts from before sunset).
    public var offset: Int

    public init(rule: Rule = .always, offset: Int = 0) {
        self.rule = rule; self.offset = offset
    }

    public static let always = DaylightCondition()
    /// The offsets offered, in minutes.
    public static let offsets = [-60, -30, -15, 0, 15, 30, 60]

    /// True when the scene may run at `date`. Without a place there's nothing to go by, so it runs.
    public func allows(at date: Date = Date(), place: SunPlace?) -> Bool {
        guard rule != .always, let place else { return true }
        let dark = SunTimes.isDark(at: date, place: place, offset: offset)
        return rule == .dark ? dark : !dark
    }
}
