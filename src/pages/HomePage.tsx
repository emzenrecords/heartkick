import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { DevicePanel } from "../components/DevicePanel";
import { Gauge } from "../components/Gauge";
import type { AppConfig, EngineSnapshot } from "../types";

const ONBOARDING_KEY = "heartkick_onboarding_done";

interface Props {
  snapshot: EngineSnapshot | null;
  onGoToSettings: () => void;
  onGoToMetrics: () => void;
}

function hrZone(bpm: number): { label: string; color: string; bg: string } | null {
  if (bpm <= 0) return null;
  if (bpm < 100) return { label: "Resting", color: "text-sky-300", bg: "bg-sky-500/15" };
  if (bpm < 120) return { label: "Warm-up", color: "text-emerald-300", bg: "bg-emerald-500/15" };
  if (bpm < 140) return { label: "Fat Burn", color: "text-lime-300", bg: "bg-lime-500/15" };
  if (bpm < 165) return { label: "Cardio", color: "text-amber-300", bg: "bg-amber-500/15" };
  return { label: "Peak", color: "text-rose-300", bg: "bg-rose-500/15" };
}

function formatDuration(startedAt: string | null, lastAt: string | null): string {
  if (!startedAt || !lastAt) return "—";
  const sec = Math.max(
    0,
    Math.floor((new Date(lastAt).getTime() - new Date(startedAt).getTime()) / 1000),
  );
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

export function HomePage({ snapshot, onGoToSettings, onGoToMetrics }: Props) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [onboardingDone, setOnboardingDone] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ONBOARDING_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectErr, setReconnectErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .getConfig()
      .then((cfg) => {
        setConfig(cfg);
        if (cfg.bluetooth.device_address) {
          finishOnboarding();
        }
      })
      .catch(() => {});
  }, []);

  const isConnected = snapshot?.state === "connected";
  const isBusy = snapshot?.state === "connecting" || snapshot?.state === "scanning";

  useEffect(() => {
    if (isConnected) {
      finishOnboarding();
    }
  }, [isConnected]);

  function finishOnboarding() {
    setOnboardingDone(true);
    try {
      localStorage.setItem(ONBOARDING_KEY, "1");
    } catch {
      /* ignore */
    }
  }

  async function quickReconnect() {
    const addr = config?.bluetooth.device_address;
    if (!addr) return;
    setReconnecting(true);
    setReconnectErr(null);
    try {
      await api.connect(addr);
    } catch (e) {
      setReconnectErr(String(e));
    } finally {
      setReconnecting(false);
    }
  }

  // First-run onboarding view: prompt to scan & pair a device, with Skip option.
  if (!onboardingDone && !isConnected && config && !config.bluetooth.device_address) {
    return (
      <div class="mx-auto max-w-lg py-6 space-y-6">
        <div class="rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-white/[0.02] p-6 shadow-2xl space-y-5">
          <div class="flex items-start justify-between gap-4">
            <div class="space-y-1.5">
              <div class="inline-flex items-center gap-2 rounded-full bg-rose-500/15 px-3 py-1 text-xs font-medium text-rose-300">
                First-time setup
              </div>
              <h1 class="text-2xl font-semibold tracking-tight text-white">
                Connect your Heart Rate Monitor
              </h1>
              <p class="text-sm text-white/55">
                Turn on Heart Rate Broadcast on your watch or chest strap, then scan to pair.
                heartkick will remember it for instant auto-connect.
              </p>
            </div>
          </div>

          <DevicePanel
            snapshot={snapshot}
            defaultAutoSave={true}
            onConnected={() => {
              finishOnboarding();
              api
                .getConfig()
                .then(setConfig)
                .catch(() => {});
            }}
          />

          <div class="flex items-center justify-between border-t border-white/10 pt-4">
            <span class="text-xs text-white/40">
              You can always pair or switch devices later in Settings.
            </span>
            <button
              type="button"
              class="rounded-lg bg-white/10 px-4 py-1.5 text-xs font-medium text-white/80 transition-colors hover:bg-white/15 hover:text-white"
              onClick={finishOnboarding}
            >
              Skip for now
            </button>
          </div>
        </div>
      </div>
    );
  }

  const bpm = snapshot?.last_sample?.bpm ?? 0;
  const zone = hrZone(bpm);
  const session = snapshot?.session;
  const savedAddr = config?.bluetooth.device_address ?? null;
  const savedName = config?.bluetooth.device_name ?? null;
  const activeLabel =
    snapshot?.device_address && snapshot.device_address === savedAddr && savedName
      ? savedName
      : (snapshot?.device_address ?? savedName ?? "No device");

  return (
    <div class="space-y-6">
      {/* Top status bar */}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div
            class={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
              isConnected
                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                : isBusy
                  ? "border-amber-500/25 bg-amber-500/10 text-amber-300"
                  : "border-white/10 bg-white/5 text-white/55"
            }`}
          >
            <span
              class={`h-2 w-2 rounded-full ${
                isConnected
                  ? "bg-emerald-400"
                  : isBusy
                    ? "animate-pulse bg-amber-400"
                    : "bg-white/30"
              }`}
            />
            <span>
              {isConnected
                ? activeLabel
                : isBusy
                  ? `${snapshot?.state === "connecting" ? "Connecting" : "Scanning"}…`
                  : "Disconnected"}
            </span>
            {isConnected && snapshot?.battery != null && (
              <span class="border-l border-emerald-400/25 pl-2 text-emerald-200/80">
                {snapshot.battery}%
              </span>
            )}
          </div>
          {zone && (
            <span
              class={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${zone.bg} ${zone.color}`}
            >
              {zone.label}
            </span>
          )}
        </div>

        <div class="flex items-center gap-2">
          {isConnected ? (
            <button
              type="button"
              class="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              onClick={() => api.disconnect()}
            >
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              class="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              onClick={onGoToSettings}
            >
              Manage Devices
            </button>
          )}
        </div>
      </div>

      {/* Hero Gauge Card */}
      <div class="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-gradient-to-b from-white/[0.04] to-white/[0.015] py-8 px-4">
        {isConnected && bpm > 0 && (
          <div
            class="pointer-events-none absolute left-1/2 top-1/2 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl opacity-20"
            style={{ background: "var(--color-pulse)" }}
          />
        )}
        <div class="relative flex flex-col items-center justify-center">
          <Gauge snapshot={snapshot} />
        </div>
      </div>

      {/* Disconnected callout with 1-click reconnect or settings shortcut */}
      {!isConnected && (
        <div class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/20 bg-amber-500/[0.08] px-5 py-4">
          <div class="min-w-0">
            <div class="text-sm font-semibold text-amber-300">
              {savedAddr ? `Ready to connect to ${savedName ?? savedAddr}` : "No device connected"}
            </div>
            <p class="mt-0.5 text-xs text-white/55">
              {savedAddr
                ? "Make sure your sensor is broadcasting heart rate, or switch devices in Settings."
                : "Pair a Bluetooth heart rate monitor in Settings to start tracking live BPM."}
            </p>
            {reconnectErr && <p class="mt-1.5 text-xs text-red-300">{reconnectErr}</p>}
          </div>
          <div class="flex items-center gap-2 shrink-0">
            {savedAddr && (
              <button
                type="button"
                class="rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-40"
                style={{ background: "var(--color-pulse)" }}
                onClick={quickReconnect}
                disabled={reconnecting || isBusy}
              >
                {reconnecting || snapshot?.state === "connecting" ? "Connecting…" : "Connect now"}
              </button>
            )}
            <button
              type="button"
              class="rounded-lg border border-white/10 bg-white/10 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-white/15"
              onClick={onGoToSettings}
            >
              {savedAddr ? "Switch device" : "Scan in Settings"}
            </button>
          </div>
        </div>
      )}

      {/* Live Quick Stats Strip */}
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Min BPM" value={session?.min_bpm != null ? `${session.min_bpm}` : "—"} />
        <StatCard
          label="Avg BPM"
          value={session?.avg_bpm != null ? `${Math.round(session.avg_bpm)}` : "—"}
        />
        <StatCard label="Max BPM" value={session?.max_bpm != null ? `${session.max_bpm}` : "—"} />
        <StatCard
          label="HRV (RMSSD)"
          value={snapshot?.rmssd != null ? `${Math.round(snapshot.rmssd)} ms` : "—"}
        />
      </div>

      {/* Session footer */}
      <div class="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-xs text-white/45">
        <div class="flex items-center gap-4">
          <span>
            Session:{" "}
            <strong class="font-medium text-white/75">
              {formatDuration(session?.started_at ?? null, session?.last_at ?? null)}
            </strong>
          </span>
          <span>
            Samples: <strong class="font-medium text-white/75">{session?.samples ?? 0}</strong>
          </span>
        </div>
        <button
          type="button"
          class="font-medium text-white/70 transition-colors hover:text-white"
          onClick={onGoToMetrics}
        >
          View live chart →
        </button>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div class="rounded-xl border border-white/[0.06] bg-white/[0.03] px-4 py-3.5">
      <div class="text-[11px] font-medium uppercase tracking-wider text-white/40">{label}</div>
      <div class="mt-1 text-2xl font-semibold tabular-nums text-white">{value}</div>
    </div>
  );
}
