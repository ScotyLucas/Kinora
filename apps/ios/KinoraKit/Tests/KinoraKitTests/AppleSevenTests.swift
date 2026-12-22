import Foundation
import Testing
@testable import KinoraKit

@Suite struct AppleSevenTests {
    private func profile(_ json: String) throws -> Profile {
        let d = JSONDecoder(); d.keyDecodingStrategy = .convertFromSnakeCase
        return try d.decode(Profile.self, from: Data(json.utf8))
    }

    @Test func profileDecodesSubtitleFieldsAndOlderServers() throws {
        let p = try profile(#"{"id":1,"name":"A","color":"c","has_pin":false,"is_kids":false,"sub_size":"xlarge","sub_back":"shadow"}"#)
        #expect(p.subSize == "xlarge" && p.subBack == "shadow")
        let old = try profile(#"{"id":1,"name":"A","color":"c","has_pin":false,"is_kids":false}"#)
        #expect(old.subSize == nil && old.subBack == nil)
    }

    @Test func updateEncodesOnlyWhatIsSet() throws {
        let e = JSONEncoder(); e.keyEncodingStrategy = .convertToSnakeCase
        let s = String(decoding: try e.encode(ProfileUpdate(subSize: "large")), as: UTF8.self)
        #expect(s == #"{"sub_size":"large"}"#)
    }

    @Test func styleMapping() {
        for (a, b) in [(SubtitleStyle.Size.small, "small"), (.medium, "normal"), (.large, "large"), (.huge, "xlarge")] {
            #expect(SubtitleStyle.serverValue(a) == b)
            #expect(SubtitleStyle.size(fromServer: b) == a)
        }
        #expect(SubtitleStyle.serverValue(.none) == nil)
        #expect(SubtitleStyle.background(fromServer: "shadow") == .shadow)
        #expect(SubtitleStyle.background(fromServer: "x") == nil)
    }

    @Test func followingTheProfile() throws {
        let device = SubtitleStyle(size: .small, background: .box, color: .yellow)
        // an older server: the device setting is used as it is
        #expect(device.following(nil) == device)
        let old = try profile(#"{"id":1,"name":"A","color":"c","has_pin":false,"is_kids":false}"#)
        #expect(device.following(old) == device)
        // a newer server: size and background follow it, colour stays on the device
        let p = try profile(#"{"id":1,"name":"A","color":"c","has_pin":false,"is_kids":false,"sub_size":"xlarge","sub_back":"shadow"}"#)
        #expect(device.following(p) == SubtitleStyle(size: .huge, background: .shadow, color: .yellow))
        // "no background" is the device's own choice
        #expect(SubtitleStyle(size: .small, background: .none).following(p).background == .none)
    }

    @Test func deviceChoicesMoveToANewProfileOnce() throws {
        let fresh = try profile(#"{"id":1,"name":"A","color":"c","has_pin":false,"is_kids":false,"sub_size":"normal","sub_back":"box"}"#)
        #expect(SubtitleStyle(size: .large, background: .shadow).adoption(by: fresh) == ProfileUpdate(subSize: "large", subBack: "shadow"))
        #expect(SubtitleStyle(size: .medium, background: .box, color: .yellow).adoption(by: fresh) == nil)
        #expect(SubtitleStyle(size: .medium, background: .none).adoption(by: fresh) == nil)
        let set = try profile(#"{"id":1,"name":"A","color":"c","has_pin":false,"is_kids":false,"sub_size":"small","sub_back":"box"}"#)
        #expect(SubtitleStyle(size: .huge).adoption(by: set) == nil)
        #expect(SubtitleStyle(size: .huge).adoption(by: nil) == nil)
    }

    @Test func peopleDecoding() throws {
        let d = JSONDecoder(); d.keyDecodingStrategy = .convertFromSnakeCase
        let p = try d.decode(ItemPeople.self, from: Data(#"{"cast":[{"id":1,"name":"A","role":"Neo"}],"crew":[{"id":2,"name":"B","role":"Director"},{"id":3,"name":"C","role":"Director"}]}"#.utf8))
        #expect(p.cast.count == 1 && p.crewByRole.count == 1 && p.crewByRole[0].people.count == 2)
        let empty = try d.decode(ItemPeople.self, from: Data("{}".utf8))
        #expect(empty.isEmpty)
        let nulls = try d.decode(ItemPeople.self, from: Data(#"{"cast":null,"crew":null}"#.utf8))
        #expect(nulls.isEmpty)
    }

    @Test func stillWatchingCounter() {
        var s = StillWatching()
        s.opened(1)                       // by hand
        s.advanced(to: 2); s.opened(2)
        s.advanced(to: 3); s.opened(3)
        #expect(!s.shouldAsk)
        s.advanced(to: 4); s.opened(4)
        #expect(s.shouldAsk && s.count == 3)
        s.interacted()
        #expect(!s.shouldAsk && s.count == 0)
        s.advanced(to: 5); s.advanced(to: 6); s.advanced(to: 7)
        #expect(s.shouldAsk)
        s.opened(99)                      // another episode picked by hand
        #expect(s.count == 0)
    }
}
