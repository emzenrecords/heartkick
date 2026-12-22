/// Device scan / connect / disconnect controls.

import { useState } from "preact/hooks";
import { api, onEngineEvent } from "../api";
import type { DeviceInfo, EngineSnapshot } from "../types";

interface Props {
  snapshot: EngineSnapshot | null;
  onConnected?: (address: string, name: string | null, saveAutoConnect: boolean) => void;
  defaultAutoSave?: boolean;
  hideConnectedCard?: boolean;
}

function signalLabel(rssi: number | null): { text: string; color: string } {
  if (rssi == null) return { text: "", color: "text-white/30" };
  if (rssi >= -60) return { text: `${rssi} dBm · Strong`, color: "text-emerald-400/80" };
  if (rssi >= -78) return { text: `${rssi} dBm · Good`, color: "text-amber-400/80" };
  return { text: `${rssi} dBm · Weak`, color: "text-white/40" };
}

export function DevicePanel({
  snapshot,
  onConnected,
  defaultAutoSave = true,
  hideConnectedCard = false,
}: Props) {
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [autoSave, setAutoSave] = useState(defaultAutoSave);

  const state = snapshot?.state ?? "disconnected";
  const isConnected = state === "connected";

  async function scan(overrideShowAll?: boolean) {
    const all = overrideShowAll ?? showAll;
    setScanning(true);
    setError(null);
    setDevices([]);

    // Subscribe to device_found events so the list populates as devices appear.
    const unlisten = await onEngineEvent((evt) => {
      if (evt.type !== "device_found") return;
      const d = evt.device;
      if (!all && !d.advertises_hr) return;
      setDevices((prev) =>
        prev.some((x) => x.address === d.address) ? prev : [...prev, d],
      );
    });

    let found: DeviceInfo[] = [];
    try {
      found = await api.scan(8000, !all);
    } catch {
      // On mobile the first scan call may trigger the OS Bluetooth permission
      // dialog, which cancels the ongoing scan. Wait briefly then retry once.
      await new Promise<void>((r) => setTimeout(r, 700));
      try {
        found = await api.scan(8000, !all);
      } catch (e) {
        unlisten();
        setError(String(e));
        setScanning(false);
        return;
      }
    }

    unlisten();
    // Sort HR-advertising devices first, then by signal strength (strongest first).
    found.sort((a, b) => {
      if (a.advertises_hr !== b.advertises_hr) return a.advertises_hr ? -1 : 1;
      return (b.rssi ?? -999) - (a.rssi ?? -999);
    });
    setDevices(found);
    setScanned(true);
    setScanning(false);
  }

  async function connect(device: DeviceInfo) {
    setConnecting(device.address);
    setError(null);
    try {
      await api.connect(device.address);
      if (autoSave) {
        await api.saveDevice(device.address, device.name, true).catch(() => {});
      }
      onConnected?.(device.address, device.name, autoSave);
    } catch (e) {
      setError(String(e));
    } finally {
      setConnecting(null);
    }
  }

  if (isConnected && !hideConnectedCard) {
    const battery = snapshot?.battery;
    return (
      <div class="flex items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3.5">
        <div class="flex items-center gap-3 min-w-0">
          <span class="relative flex h-2.5 w-2.5 shrink-0">
            <span class="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span class="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </span>
          <div class="min-w-0">
            <div class="flex items-center gap-2 text-sm font-semibold text-emerald-300">
              Connected
              {battery != null && (
                <span class="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-200">
                  {battery}% battery
                </span>
              )}
            </div>
            {snapshot?.device_address && (
              <div class="mt-0.5 truncate font-mono text-xs text-white/50">
                {snapshot.device_address}
              </div>
            )}
          </div>
        </div>
        <button
          class="ml-3 shrink-0 rounded-lg border border-white/10 bg-white/10 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-white/15"
          onClick={() => {
            api.disconnect();
            setDevices([]);
          }}
        >
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs text-white/55">
          <span
            class={`h-2 w-2 rounded-full ${
              state === "connecting"
                ? "animate-pulse bg-amber-400"
                : state === "scanning" || scanning
                  ? "animate-pulse bg-sky-400"
                  : isConnected
                    ? "bg-emerald-400"
                    : "bg-white/25"
            }`}
          />
          <span class="capitalize">{scanning ? "Scanning…" : state}</span>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              showAll
                ? "bg-white/15 text-white"
                : "bg-white/5 text-white/50 hover:bg-white/10 hover:text-white/80"
            }`}
            onClick={() => setShowAll((v) => !v)}
            title={showAll ? "Showing all BLE devices" : "Showing HR monitors only"}
          >
            {showAll ? "All BLE" : "HR only"}
          </button>
          <button
            type="button"
            class="rounded-lg px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-40"
            style={{ background: "var(--color-pulse)" }}
            onClick={() => scan()}
            disabled={scanning || state === "connecting"}
          >
            {scanning ? "Scanning…" : scanned ? "Scan again" : "Scan devices"}
          </button>
        </div>
      </div>

      {/* Streamlined auto-connect option */}
      <label class="flex items-center gap-2 text-xs text-white/55 cursor-pointer select-none">
        <input
          type="checkbox"
          class="accent-[var(--color-pulse)] h-3.5 w-3.5 rounded"
          checked={autoSave}
          onChange={(e) => setAutoSave(e.currentTarget.checked)}
        />
        <span>Save &amp; auto-connect to this device on startup</span>
      </label>

      {error && (
        <div class="rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Device list */}
      {devices.length > 0 && (
        <ul class="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
          {devices.map((d) => {
            const sig = signalLabel(d.rssi);
            const isCurrent = isConnected && snapshot?.device_address === d.address;
            return (
              <li
                key={d.address}
                class="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-white/[0.03]"
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="truncate text-sm font-medium text-white">
                      {d.name ?? "Unknown BLE device"}
                    </span>
                    {d.advertises_hr && (
                      <span class="shrink-0 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                        HR
                      </span>
                    )}
                  </div>
                  <div class="mt-0.5 flex items-center gap-2 truncate font-mono text-xs text-white/40">
                    <span>{d.address}</span>
                    {sig.text && <span class={`font-sans ${sig.color}`}>{sig.text}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  class="ml-2 shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40"
                  style={
                    isCurrent
                      ? { background: "rgba(16,185,129,0.2)", color: "#6ee7b7" }
                      : { background: "rgba(255,255,255,0.1)", color: "#fff" }
                  }
                  onClick={() => connect(d)}
                  disabled={connecting !== null || isCurrent}
                >
                  {isCurrent
                    ? "Connected"
                    : connecting === d.address
                      ? "Connecting…"
                      : "Connect"}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {scanning && devices.length === 0 && (
        <div class="rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-8 text-center text-sm text-white/45">
          Scanning for {showAll ? "all nearby BLE devices" : "heart rate monitors"}…
        </div>
      )}

      {!scanning && devices.length === 0 && (
        <div class="rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-7 text-center text-sm text-white/35">
          {!scanned ? (
            <>
              Click <strong class="text-white/60">Scan devices</strong> to discover nearby sensors
            </>
          ) : !showAll && !error ? (
            <>
              No heart rate monitors found.{" "}
              <button
                type="button"
                class="text-white/70 underline underline-offset-2 hover:text-white transition-colors"
                onClick={() => {
                  setShowAll(true);
                  scan(true);
                }}
              >
                Search all BLE devices
              </button>
            </>
          ) : (
            <>No BLE devices found nearby. Make sure Heart Rate Broadcast is enabled.</>
          )}
        </div>
      )}
    </div>
  );
}
