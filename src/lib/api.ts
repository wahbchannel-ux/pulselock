// Thin wrapper over Tauri commands. In a plain browser (preview mode)
// every call resolves with simulated data so the UI stays fully demoable.
import { invoke } from '@tauri-apps/api/core';

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface CmdResult { ok: boolean; stdout: string; stderr: string }
export interface PingSample { host: string; ms: number | null; ok: boolean }

async function call<T>(cmd: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  if (!inTauri) return fallback;
  try {
    return await invoke<T>(cmd, args);
  } catch {
    return fallback;
  }
}

const ok: CmdResult = { ok: true, stdout: 'done (preview)', stderr: '' };

export const api = {
  isAdmin: () => call<boolean>('is_admin', {}, false),
  wifiInterfaces: () => call<string[]>('wifi_interfaces', {}, ['Wi-Fi']),
  createSnapshot: (interfaceName: string) =>
    call<string>('create_snapshot', { interface: interfaceName }, 'preview-snapshot.json'),
  setWifiAutoconfig: (interfaceName: string, enabled: boolean) =>
    call<CmdResult>('set_wifi_autoconfig', { interface: interfaceName, enabled }, ok),
  setAdapterPowerSaving: (interfaceName: string, maxPerformance: boolean) =>
    call<CmdResult>('set_adapter_power_saving', { interface: interfaceName, maxPerformance }, ok),
  setRoamingAndBand: (interfaceName: string, lowestRoaming: boolean, prefer5ghz: boolean) =>
    call<CmdResult>('set_roaming_and_band', { interface: interfaceName, lowestRoaming, prefer5ghz }, ok),
  flushNetwork: (resetStack: boolean) => call<CmdResult[]>('flush_network', { resetStack }, [ok]),
  pingHost: (host: string) =>
    call<PingSample>('ping_host', { host }, { host, ms: 18 + Math.random() * 22, ok: true }),
  benchmarkDns: () =>
    call<PingSample[]>('benchmark_dns', {}, [
      { host: '1.1.1.1', ms: 9, ok: true },
      { host: '8.8.8.8', ms: 14, ok: true },
      { host: '9.9.9.9', ms: 21, ok: true },
    ]),
  applyDns: (interfaceName: string, server: string) =>
    call<CmdResult>('apply_dns', { interface: interfaceName, server }, ok),
  setGamingTweaks: (enabled: boolean) => call<CmdResult[]>('set_gaming_tweaks', { enabled }, [ok]),
  setPowerPlan: (highPerformance: boolean) =>
    call<CmdResult>('set_power_plan', { highPerformance }, ok),
  runningProcesses: () => call<string[]>('running_processes', {}, []),
  restoreSnapshot: () => call<CmdResult[]>('restore_snapshot', {}, [ok]),
};

export const REGIONS = [
  { name: 'EU West · Paris', host: '1.1.1.1' },
  { name: 'EU Central · Frankfurt', host: '8.8.8.8' },
  { name: 'EU South · Madrid', host: '9.9.9.9' },
  { name: 'EU North · London', host: '1.0.0.1' },
];

export const GAMES = [
  { name: 'Valorant', exe: 'VALORANT-Win64-Shipping.exe' },
  { name: 'Counter-Strike 2', exe: 'cs2.exe' },
  { name: 'Roblox', exe: 'RobloxPlayerBeta.exe' },
  { name: 'EA Sports FC 27', exe: 'FC27.exe' },
  { name: 'Aion 2', exe: 'Aion2.exe' },
];

export interface SystemStats {
  cpu_percent: number;
  ram_percent: number;
  gpu_percent: number | null;
  cpu_temp: number | null;
  gpu_temp: number | null;
  ssd_temp: number | null;
  battery_percent: number | null;
  plugged_in: boolean;
}

export const api2 = {
  systemStats: () =>
    call<SystemStats>('system_stats', {}, {
      cpu_percent: 32 + Math.random() * 28,
      ram_percent: 58 + Math.random() * 12,
      gpu_percent: 44 + Math.random() * 30,
      cpu_temp: 67,
      gpu_temp: 61,
      ssd_temp: 42,
      battery_percent: 82,
      plugged_in: true,
    }),
  applyPcBoost: (enabled: boolean) => call<CmdResult[]>('apply_pc_boost', { enabled }, [ok]),
  laptopProfile: (turbo: boolean) => call<CmdResult[]>('laptop_profile', { turbo }, [ok]),
  cleanSystem: () => call<CmdResult[]>('clean_system', {}, [ok]),
  createRestorePoint: () => call<CmdResult>('create_restore_point', {}, ok),
};
