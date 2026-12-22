/// Settings page: unified Bluetooth & Devices management, General, API, and paths.

import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { api } from "../api";
import { DevicePanel } from "../components/DevicePanel";
import { LOCALES } from "../i18n";
import type { AppConfig, EngineSnapshot } from "../types";

interface Props {
  snapshot: EngineSnapshot | null;
  onLocaleChange?: (locale: string) => void;
}

export function SettingsPage({ snapshot, onLocaleChange }: Props) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [paths, setPaths] = useState<{ config: string; data: string } | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connectingSaved, setConnectingSaved] = useState(false);

  async function refreshConfig() {
    const cfg = await api.getConfig();
    setConfig(cfg);
  }

  useEffect(() => {
    refreshConfig();
    api.configPaths().then(setPaths);
  }, []);

  if (!config) return <div class="text-sm text-white/50">Loading…</div>;

  const update = (fn: (c: AppConfig) => AppConfig) => setConfig((c) => (c ? fn(c) : c));

  async function save(nextConfig?: AppConfig) {
    const target = nextConfig ?? config;
    if (!target) return;
    setError(null);
    try {
      await api.saveConfig(target);
      setSavedAt(Date.now());
      onLocaleChange?.(target.general.locale);
    } catch (e) {
      setError(String(e));
    }
  }

  async function toggleAutoReconnect(enabled: boolean) {
    if (!config) return;
    const next: AppConfig = {
      ...config,
      bluetooth: { ...config.bluetooth, auto_reconnect: enabled },
    };
    setConfig(next);
    await save(next);
  }

  async function forgetSavedDevice() {
    setError(null);
    try {
      await api.clearDevice();
      await refreshConfig();
      setSavedAt(Date.now());
    } catch (e) {
      setError(String(e));
    }
  }

  async function connectSavedDevice() {
    if (!config?.bluetooth.device_address) return;
    setConnectingSaved(true);
    setError(null);
    try {
      await api.connect(config.bluetooth.device_address);
    } catch (e) {
      setError(String(e));
    } finally {
      setConnectingSaved(false);
    }
  }

  const isConnected = snapshot?.state === "connected";
  const savedAddr = config.bluetooth.device_address;
  const savedName = config.bluetooth.device_name;

  return (
    <div class="space-y-6 pb-20">
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-xl font-semibold tracking-tight">Settings</h2>
          <p class="mt-0.5 text-xs text-white/45">
            Manage your Bluetooth sensors, auto-connect preferences, and API.
          </p>
        </div>
      </div>

      {error && (
        <div class="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Bluetooth & Devices (Consolidated) */}
      <Section
        title="Bluetooth & Devices"
        subtitle="Pair your heart rate monitor and configure automatic connection."
      >
        {/* Auto-connect saved device card */}
        <div class="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="text-xs font-medium uppercase tracking-wider text-white/40">
                Saved Device
              </div>
              {savedAddr ? (
                <div class="mt-1">
                  <div class="truncate text-sm font-semibold text-white">
                    {savedName ?? "Saved HR Monitor"}
                  </div>
                  <div class="font-mono text-xs text-white/45">{savedAddr}</div>
                </div>
              ) : (
                <div class="mt-1 text-sm text-white/45">
                  None saved yet — scan and connect a device below.
                </div>
              )}
            </div>
            {savedAddr && (
              <div class="flex items-center gap-2">
                {!isConnected && (
                  <button
                    type="button"
                    class="rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                    style={{ background: "var(--color-pulse)" }}
                    onClick={connectSavedDevice}
                    disabled={connectingSaved || snapshot?.state === "connecting"}
                  >
                    {connectingSaved || snapshot?.state === "connecting"
                      ? "Connecting…"
                      : "Connect"}
                  </button>
                )}
                <button
                  type="button"
                  class="rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white/70 transition-colors hover:bg-red-500/20 hover:text-red-300"
                  onClick={forgetSavedDevice}
                >
                  Forget
                </button>
              </div>
            )}
          </div>

          <div class="border-t border-white/10 pt-3">
            <Toggle
              label="Auto-connect on startup & reconnect on drop"
              value={config.bluetooth.auto_reconnect}
              onChange={toggleAutoReconnect}
            />
          </div>
        </div>

        {/* Scanner & Active Connection */}
        <div class="pt-1">
          <DevicePanel
            snapshot={snapshot}
            defaultAutoSave={true}
            onConnected={() => {
              refreshConfig();
            }}
          />
        </div>
      </Section>

      {/* General */}
      <Section title="General">
        <Field label="Language">
          <select
            class="w-full rounded-lg border border-white/10 bg-white/10 px-3 py-2 text-sm"
            value={config.general.locale}
            onChange={(e) =>
              update((c) => ({
                ...c,
                general: { ...c.general, locale: e.currentTarget.value },
              }))
            }
          >
            {Object.entries(LOCALES).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </Section>

      {/* REST API */}
      <Section title="HTTP API & IPC" subtitle="Expose live heart rate data to local tools.">
        <Toggle
          label="Enable HTTP API"
          value={config.api.http_enabled}
          onChange={(v) => update((c) => ({ ...c, api: { ...c.api, http_enabled: v } }))}
        />
        <Field label="Bind address">
          <input
            class="w-full rounded-lg border border-white/10 bg-white/10 px-3 py-1.5 font-mono text-sm"
            value={config.api.http_bind}
            onInput={(e) =>
              update((c) => ({ ...c, api: { ...c.api, http_bind: e.currentTarget.value } }))
            }
          />
        </Field>
        <Toggle
          label="Enable IPC socket"
          value={config.api.socket_enabled}
          onChange={(v) => update((c) => ({ ...c, api: { ...c.api, socket_enabled: v } }))}
        />
        <Field label="API token">
          <div class="flex gap-2">
            <input
              class="flex-1 rounded-lg border border-white/10 bg-white/10 px-3 py-1.5 font-mono text-sm"
              type="text"
              placeholder="Leave empty to disable auth"
              value={config.api.api_token ?? ""}
              onInput={(e) =>
                update((c) => ({
                  ...c,
                  api: { ...c.api, api_token: e.currentTarget.value || null },
                }))
              }
            />
            <button
              class="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-sm transition-colors hover:bg-white/15"
              type="button"
              onClick={() => {
                const token = Array.from(crypto.getRandomValues(new Uint8Array(24)))
                  .map((b) => b.toString(16).padStart(2, "0"))
                  .join("");
                update((c) => ({ ...c, api: { ...c.api, api_token: token } }));
              }}
            >
              Generate
            </button>
          </div>
          <p class="text-xs text-white/35 mt-1">
            When set, all requests must include{" "}
            <span class="font-mono">Authorization: Bearer &lt;token&gt;</span>
          </p>
        </Field>
      </Section>

      {/* File paths */}
      {paths && (
        <div class="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5 text-xs text-white/40 space-y-1">
          <div>
            Config: <span class="font-mono text-white/60">{paths.config}</span>
          </div>
          <div>
            Data: <span class="font-mono text-white/60">{paths.data}</span>
          </div>
        </div>
      )}

      {/* Sticky save button */}
      <div class="sticky bottom-4 z-10 flex items-center justify-end gap-3">
        {savedAt && Date.now() - savedAt < 3000 && (
          <span class="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
            Saved!
          </span>
        )}
        <button
          class="rounded-lg px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-opacity hover:opacity-90"
          style={{ background: "var(--color-pulse)" }}
          onClick={() => save()}
        >
          Save settings
        </button>
      </div>
    </div>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ComponentChildren;
}) {
  return (
    <div class="space-y-3.5 rounded-2xl border border-white/[0.07] bg-white/[0.03] p-5">
      <div>
        <h3 class="text-sm font-semibold tracking-wide text-white">{title}</h3>
        {subtitle && <p class="mt-0.5 text-xs text-white/45">{subtitle}</p>}
      </div>
      <div class="space-y-3">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="block space-y-1">
      <span class="text-sm text-white/70">{label}</span>
      {children}
    </label>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label class="flex items-center justify-between gap-3 cursor-pointer">
      {label && <span class="text-sm text-white/75">{label}</span>}
      <button
        type="button"
        class="relative h-6 w-11 shrink-0 rounded-full transition-colors"
        style={{ background: value ? "var(--color-pulse)" : "rgba(255,255,255,0.15)" }}
        onClick={() => onChange(!value)}
        aria-pressed={value}
      >
        <span
          class="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-150"
          style={{ transform: value ? "translateX(1.25rem)" : "translateX(0)" }}
        />
      </button>
    </label>
  );
}
