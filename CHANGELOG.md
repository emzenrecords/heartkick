# Changelog (emzenrecords/heartkick Fork)

All notable changes in this fork compared to upstream [`dhopcs/heartkick`](https://github.com/dhopcs/heartkick).

## [Unreleased / Fork v1.1] - 2026-12-22

### Fixed
- **Windows / Garmin BLE Connection Timeout (`device ... not found within 10 s`)**:
  - Updated `src-tauri/src/bluetooth/blec_source.rs` so `connect()` checks cached peripherals on the `btleplug` adapter first (`adapter.peripherals()`) and listens to both `CentralEvent::DeviceDiscovered` and `CentralEvent::DeviceUpdated` when scanning. Fixes connection failures on Garmin Forerunner 165 and similar BLE HR broadcasters on Windows.
- **Auto-Reconnect Config Respect**:
  - Updated `Engine::connect` reconnect loop (`src-tauri/src/core/engine.rs`) to respect `bluetooth.auto_reconnect` when toggled off.

### Added
- **Live Hot-Reload for Integrations (No Restart Needed)**:
  - Introduced `IntegrationManager` (`src-tauri/src/integrations/mod.rs`) with managed `actix_web::dev::ServerHandle` lifecycles for Overlay and Prometheus HTTP servers and hot-swappable `Registry` for Webhooks, OSC, and Prometheus Push.
  - Clicking **Apply & Save** on the Integrations page now starts, stops, or rebinds servers and updates sinks immediately without restarting the app.
- **First-Run Onboarding Flow on Home**:
  - Opening the app for the first time with no saved device now displays a guided Scan & Pair onboarding card with a **Skip for now** option.
- **Saved Device Friendly Name & Streamlined Auto-Connect**:
  - Added `bluetooth.device_name` to `Config`, `save_device(address, name, auto_reconnect)`, and `clear_device` Tauri commands.
  - One-click checkbox while pairing saves the device for automatic startup connection, plus quick Connect / Forget / Auto-Connect controls in Settings.
- **Redesigned Home Dashboard**:
  - Added live connection & battery status bar, dynamic Heart Rate Zone badge (Resting / Warm-up / Fat Burn / Cardio / Peak), ambient pulse glow, quick 4-card stats strip (Min / Avg / Max BPM, HRV RMSSD), session summary footer, and 1-click Reconnect shortcut when disconnected.
- **Custom Fork App Icon**:
  - Designed a new obsidian-and-gradient Heart + ECG Pulse app icon across all desktop, Windows installer, and mobile icon sizes.
- **Project Architecture Guide (`GEMINI.md`)**:
  - Added `GEMINI.md` documenting the Rust + Preact architecture, module map, BLE/hot-reload flows, and build workflows.

### Changed
- **Consolidated Devices into Settings**:
  - Moved Bluetooth device scanning, active connection management, and auto-connect configuration into the **Settings** page and removed the redundant standalone **Devices** tab for a cleaner 5-tab navigation layout.
- **Integrations UI Polish**:
  - Removed the restart warning, added live Active/Off status badges per integration, added 1-click **Copy URL** buttons for Overlay and Prometheus endpoints, and added inline error feedback if a bind address fails.
