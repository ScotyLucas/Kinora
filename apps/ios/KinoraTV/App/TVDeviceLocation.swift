import CoreLocation
import KinoraKit

/// Finds where the Apple TV is, once, for the sun times of the Home scenes' "only when it's dark" condition.
/// Asked only when the user picks this in Settings; the place is rounded to about a kilometre and stays on the device.
@MainActor @Observable
final class TVDeviceLocation: NSObject, CLLocationManagerDelegate {
    static let shared = TVDeviceLocation()

    enum State: Equatable { case idle, locating, denied, failed }
    private(set) var state: State = .idle

    private let manager = CLLocationManager()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    /// Asks for access the first time, then looks the place up.
    func locate() {
        switch manager.authorizationStatus {
        case .notDetermined:
            state = .locating
            manager.requestWhenInUseAuthorization()
        case .denied, .restricted:
            state = .denied
        default:
            state = .locating
            manager.requestLocation()
        }
    }

    /// At launch: a fresh place when access was given earlier, so a move or a wrong first fix heals by itself.
    func refreshIfAllowed() {
        guard HomeScenes.shared.deviceLocation != nil, HomeScenes.shared.city == nil else { return }
        let s = manager.authorizationStatus
        if s == .authorizedWhenInUse || s == .authorizedAlways { manager.requestLocation() }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            guard self.state == .locating else { return }
            switch status {
            case .authorizedWhenInUse, .authorizedAlways: self.manager.requestLocation()
            case .denied, .restricted: self.state = .denied
            default: break
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let c = locations.last?.coordinate else { return }
        let lat = (c.latitude * 100).rounded() / 100, lon = (c.longitude * 100).rounded() / 100
        Task { @MainActor in
            HomeScenes.shared.deviceLocation = SunPlace(name: "", latitude: lat, longitude: lon, timeZone: TimeZone.current.identifier)
            if self.state == .locating { HomeScenes.shared.city = nil }
            self.state = .idle
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in if self.state == .locating { self.state = .failed } }
    }
}
