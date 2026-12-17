import Foundation
import Testing
@testable import KinoraKit

@Suite struct DaylightTests {
    let budapest = SunPlace.cities[0]
    let tromso = SunPlace(name: "Tromsø", latitude: 69.649, longitude: 18.956)

    /// A UTC time.
    func utc(_ y: Int, _ mo: Int, _ d: Int, _ h: Int, _ mi: Int = 0) -> Date {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c.date(from: DateComponents(year: y, month: mo, day: d, hour: h, minute: mi))!
    }

    func calendar(_ zone: String) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: zone)!
        return c
    }

    func near(_ a: Date?, _ b: Date, minutes: Double = 3) -> Bool {
        guard let a else { return false }
        return abs(a.timeIntervalSince(b)) <= minutes * 60
    }

    // Reference times from the NOAA solar calculator / timeanddate.com.
    @Test func sunTimesMatchTheAlmanac() {
        // Budapest, 17 December 2026: sunrise 07:26, sunset 15:54 CET
        let bp = SunTimes.today(utc(2026, 12, 17, 11), place: budapest, calendar: calendar("Europe/Budapest"))
        #expect(near(bp.sunrise, utc(2026, 12, 17, 6, 26)))
        #expect(near(bp.sunset, utc(2026, 12, 17, 14, 54)))

        // London, 21 June 2026: sunrise 04:43, sunset 21:21 BST
        let london = SunPlace.cities.first { $0.name == "London" }!
        let ln = SunTimes.today(utc(2026, 6, 21, 12), place: london, calendar: calendar("Europe/London"))
        #expect(near(ln.sunrise, utc(2026, 6, 21, 3, 43)))
        #expect(near(ln.sunset, utc(2026, 6, 21, 20, 21)))

        // Sydney, 21 December 2026 (east of Greenwich, southern summer): sunrise 05:41, sunset 20:05 AEDT
        let sydney = SunPlace.cities.first { $0.name == "Sydney" }!
        let sy = SunTimes.today(utc(2026, 12, 21, 2), place: sydney, calendar: calendar("Australia/Sydney"))
        #expect(near(sy.sunrise, utc(2026, 12, 20, 18, 41)))
        #expect(near(sy.sunset, utc(2026, 12, 21, 9, 5)))
    }

    @Test func darkOrLight() {
        // Budapest in December: light at noon, dark in the evening, at night and before dawn
        #expect(!SunTimes.isDark(at: utc(2026, 12, 17, 11), place: budapest))
        #expect(SunTimes.isDark(at: utc(2026, 12, 17, 19), place: budapest))
        #expect(SunTimes.isDark(at: utc(2026, 12, 17, 23, 30), place: budapest))
        #expect(SunTimes.isDark(at: utc(2026, 12, 18, 5), place: budapest))
        #expect(!SunTimes.isDark(at: utc(2026, 12, 18, 7), place: budapest))
        // a minute either side of sunset (14:54 UTC)
        #expect(!SunTimes.isDark(at: utc(2026, 12, 17, 14, 50), place: budapest))
        #expect(SunTimes.isDark(at: utc(2026, 12, 17, 14, 58), place: budapest))
    }

    @Test func offsetMovesTheEdges() {
        let before = utc(2026, 12, 17, 14, 30)   // 24 minutes before sunset
        #expect(!SunTimes.isDark(at: before, place: budapest))
        #expect(SunTimes.isDark(at: before, place: budapest, offset: -30))
        let after = utc(2026, 12, 17, 15, 10)    // 16 minutes after sunset
        #expect(SunTimes.isDark(at: after, place: budapest))
        #expect(!SunTimes.isDark(at: after, place: budapest, offset: 30))
        // the morning edge moves the other way: −30 keeps it dark until 30 minutes after sunrise (06:26 UTC)
        let morning = utc(2026, 12, 18, 6, 45)
        #expect(!SunTimes.isDark(at: morning, place: budapest))
        #expect(SunTimes.isDark(at: morning, place: budapest, offset: -30))
    }

    @Test func polarNightAndMidnightSun() {
        #expect(SunTimes.isDark(at: utc(2026, 12, 17, 11), place: tromso))
        #expect(SunTimes.today(utc(2026, 12, 17, 11), place: tromso, calendar: calendar("Europe/Oslo")).sunset == nil)
        #expect(!SunTimes.isDark(at: utc(2026, 6, 21, 23), place: tromso))
        #expect(!DaylightCondition(rule: .dark).allows(at: utc(2026, 6, 21, 23), place: tromso))
    }

    @Test func conditionDecidesWhetherASceneRuns() {
        let noon = utc(2026, 12, 17, 11), evening = utc(2026, 12, 17, 19)
        let dark = DaylightCondition(rule: .dark), light = DaylightCondition(rule: .light)
        #expect(!dark.allows(at: noon, place: budapest))
        #expect(dark.allows(at: evening, place: budapest))
        #expect(light.allows(at: noon, place: budapest))
        #expect(!light.allows(at: evening, place: budapest))
        #expect(DaylightCondition.always.allows(at: noon, place: budapest))
        // no place to go by: the scene runs
        #expect(dark.allows(at: noon, place: nil))


        // stored as JSON in the settings
        let data = try! JSONEncoder().encode(DaylightCondition(rule: .dark, offset: -15))
        #expect(try! JSONDecoder().decode(DaylightCondition.self, from: data) == DaylightCondition(rule: .dark, offset: -15))
    }

    @Test func placeFromTheTimeZone() {
        #expect(SunPlace.forTimeZone(TimeZone(identifier: "Europe/Budapest")!).place.name == "Budapest")
        #expect(SunPlace.forTimeZone(TimeZone(identifier: "Europe/Budapest")!).estimated == false)
        let tokyo = SunPlace.forTimeZone(TimeZone(identifier: "Asia/Tokyo")!)
        #expect(tokyo.estimated && tokyo.place.name == "Tokyo" && tokyo.place.longitude == 135)
    }
}
