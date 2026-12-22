# GEMINI.md — heartkick Project Guide (emzenrecords Fork)

This document describes the architecture, directory layout, key workflows, and development conventions for **heartkick** (`emzenrecords/heartkick`, forked from `dhopcs/heartkick`).

## Tech Stack
- **Backend / Core Engine**: Rust (Edition 2021), Tauri 2, Tokio, `btleplug` 0.12 (Desktop BLE), `tauri-plugin-blec` (Android/iOS BLE), Actix-web 4 (HTTP API, Overlay server, Prometheus server), SQLite (`sqlx`), `rosc` (OSC).
- **Frontend**: Preact 10, TypeScript, Tailwind CSS v4, Vite 8, `uplot` (live charts), `codejar` + `prismjs` (Overlay HTML editor).
- **CI / Packaging**: GitHub Actions (`.github/workflows/ci.yml` and `.github/workflows/build.yml`) using `pnpm` + `tauri build` for Windows (`.exe`/`.msi`), macOS (`.dmg`), Linux (`.AppImage`/`.deb`), and Android (`.apk`).

---

## Repository Structure

```text
heartkick/
├── GEMINI.md                        # Developer & AI assistant architecture guide (this file)
├── CHANGELOG.md                     # Fork differences & version history
├── README.md                        # User documentation & fork overview
├── package.json                     # Frontend scripts & dependencies
├── src/                             # Preact + TypeScript UI
│   ├── main.tsx                     # App entry point
│   ├── App.tsx                      # Root layout, sidebar/mobile nav (5 tabs), HeartIcon
│   ├── api.ts                       # Typed wrappers around Tauri invoke() & event listeners
│   ├── types.ts                     # TypeScript types mirrored from Rust structs
│   ├── index.css                    # Tailwind theme (--color-pulse) & pulse animations
│   ├── hooks/
│   │   └── useEngine.ts             # Live EngineSnapshot & recent samples stream hook
│   ├── components/
│   │   ├── Gauge.tsx                # Circular BPM gauge with beat-synced pulse animation
│   │   ├── DevicePanel.tsx          # BLE scanner, HR/All-BLE filter, 1-click connect + auto-save
│   │   ├── MetricsPanel.tsx         # Live uPlot HR graph & session statistics
│   │   └── CodeEditor.tsx           # Syntax-highlighted HTML editor for OBS overlay
│   ├── pages/
│   │   ├── HomePage.tsx             # First-run onboarding (with Skip) + redesigned live dashboard
│   │   ├── MetricsPage.tsx          # Full metrics view & session reset
│   │   ├── IntegrationsPage.tsx     # Live-apply Overlay, Prometheus, OSC, Webhooks settings
│   │   ├── SettingsPage.tsx         # Consolidated Bluetooth/Devices, Auto-Connect, General, API
│   │   └── LogsPage.tsx             # In-app tracing log viewer
│   └── i18n/                        # Localization dictionaries (en.json)
└── src-tauri/                       # Rust backend & Tauri configuration
    ├── Cargo.toml                   # Rust crates & features (gui default)
    ├── tauri.conf.json              # Tauri app metadata, window size, bundle icons
    ├── icons/                       # App icons (regenerated from icons/icon_source.png)
    └── src/
        ├── main.rs                  # Binary entry point (CLI / GUI dispatch)
        ├── lib.rs                   # Tauri app builder & invoke_handler registration
        ├── daemon.rs                # Starts Engine, HTTP/IPC APIs, IntegrationManager, startup auto-connect
        ├── config.rs                # TOML config structs & persistence (config.toml)
        ├── tauri_commands.rs        # Tauri IPC commands (snapshot, scan, connect, save_config, save_device, clear_device, etc.)
        ├── bluetooth/
        │   ├── mod.rs               # HeartRateSource trait, GATT UUIDs, HR measurement parser
        │   └── blec_source.rs       # Desktop (btleplug) & Mobile (blec) BLE implementation
        ├── core/
        │   ├── engine.rs            # Central Engine: scan, connect, auto-reconnect loop, event broadcast
        │   ├── session.rs           # Session min/max/avg BPM & sample count
        │   ├── hrv.rs               # RMSSD HRV calculation from RR intervals
        │   └── history.rs           # SQLite sample persistence (history.db)
        ├── api/                     # Local HTTP API (127.0.0.1:7878) & IPC socket/named pipe
        └── integrations/
            ├── mod.rs               # Integration trait, Registry, and hot-reloadable IntegrationManager
            ├── overlay.rs           # OBS Browser Source HTTP server (/ and /api/bpm) with live ServerHandle
            ├── prometheus.rs        # Prometheus /metrics HTTP server & remote-write push integration
            ├── osc.rs               # UDP OSC sender (VRChat / VTubing)
            └── webhook.rs           # Throttled HTTP webhook sender with template variables
```

---

## Key Architecture Flows

### 1. BLE Discovery & Connection (`src-tauri/src/bluetooth/blec_source.rs`)
- `BlecSource` caches a single `btleplug::platform::Adapter` inside `OnceCell`.
- **Important Windows / Garmin fix**: When `connect(address)` is called after `scan()`, `btleplug` already holds the discovered device in its adapter cache and only emits `CentralEvent::DeviceUpdated` (not `DeviceDiscovered`) on subsequent advertisements.
- Therefore `desktop::connect()`:
  1. Checks `adapter.peripherals().await` first for an exact `props.address == target` match.
  2. Falls back to scanning for up to 10s listening to **both** `CentralEvent::DeviceDiscovered` and `CentralEvent::DeviceUpdated`.

### 2. Live Hot-Reload Integrations (`src-tauri/src/integrations/mod.rs`)
- `IntegrationManager` owns:
  - A permanent event dispatcher task reading an `Arc<RwLock<Arc<Registry>>>` (Webhooks, OSC, Prometheus Push).
  - Managed `actix_web::dev::ServerHandle` slots for both the **Overlay** and **Prometheus** HTTP servers.
- When `save_config` is invoked from the UI (`tauri_commands.rs`), it saves `config.toml`, updates in-memory config, and calls `state.integrations.reload(&config).await` — applying all integration toggles, bind addresses, OSC targets, and webhooks **immediately without restarting the app**.

### 3. Auto-Connect & Reconnect Flow
- `BluetoothConfig` stores `device_address`, `device_name`, and `auto_reconnect`.
- On startup (`daemon.rs`), if `device_address` is set and `auto_reconnect == true`, a background task attempts to connect with exponential backoff (stopping if the user connects manually or disables auto-reconnect).
- On unexpected drop (`core/engine.rs`), the reconnect loop checks `config.read().bluetooth.auto_reconnect` before retrying, and aborts immediately via `connect_generation` on manual disconnect.

### 4. First-Run Onboarding & UI Navigation
- Navigation has 5 tabs: **Home**, **Metrics**, **Integrations**, **Settings**, **Logs**.
- Device scanning & auto-connect management live inside **Settings** (`SettingsPage.tsx`) using `DevicePanel.tsx`.
- **Home** (`HomePage.tsx`) checks `localStorage["heartkick_onboarding_done"]` and saved device config; on first launch with no saved device, it presents a skippable Scan & Pair onboarding screen before showing the live BPM gauge, HR zone pill, and quick stats strip.

---

## Development & Build Commands

### Frontend (TypeScript + Vite)
```bash
pnpm install        # or npm install
pnpm dev            # Vite dev server (localhost:1420)
pnpm build          # Type-check (tsc) + production bundle (dist/)
```

### Regenerating App Icons
Edit `src-tauri/icons/icon_source.png` (1024x1024 PNG), then run:
```bash
npx tauri icon src-tauri/icons/icon_source.png
cp src-tauri/icons/icon.png public/icon.png
```

### Full Desktop Build (requires Rust + MSVC on Windows)
```bash
pnpm tauri build
```
Or push to `main` / dispatch `.github/workflows/build.yml` on GitHub Actions to build Windows (`.exe`/`.msi`), macOS (`.dmg`), Linux (`.AppImage`/`.deb`), and Android (`.apk`) artifacts automatically.
