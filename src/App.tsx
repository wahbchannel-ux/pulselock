
import { useEffect, useMemo, useState } from 'react';
import { api, api2, REGIONS, GAMES, PingSample, SystemStats } from './lib/api';
import { Home, Rocket, BatteryCharging, Wifi, Thermometer, Gamepad2, ShieldCheck, Settings, Minus, Square, Copy, X, Zap, HelpCircle } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';

type View = 'dashboard' | 'pc' | 'laptop' | 'wifi' | 'temps' | 'games' | 'backup' | 'settings';
type Theme = 'obsidian' | 'stealth' | 'cyber' | 'daylight' | 'snowing';

const NAV: { id: View; label: string; Icon: any }[] = [
  { id: 'dashboard', label: 'Dashboard', Icon: Home },
  { id: 'pc', label: 'PC & Windows Boost', Icon: Rocket },
  { id: 'laptop', label: 'Laptop Power & Saving', Icon: BatteryCharging },
  { id: 'wifi', label: 'Wi-Fi & Ping Booster', Icon: Wifi },
  { id: 'temps', label: 'Temperatures & Hardware', Icon: Thermometer },
  { id: 'games', label: 'Game Library & Shortcuts', Icon: Gamepad2 },
  { id: 'backup', label: 'Backup & Restore', Icon: ShieldCheck },
  { id: 'settings', label: 'Settings & Themes', Icon: Settings },
];

function Switch({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <button aria-label="toggle" className={`switch ${on ? 'on' : ''}`} onClick={onClick} />;
}

function Row({ title, desc, on, onClick }: { title: string; desc: string; on: boolean; onClick: () => void }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', padding: '14px 4px', borderBottom: '1px solid var(--border)' }}>
      <div>
        <div style={{ fontWeight: 700 }}>{title}</div>
        <div style={{ color: 'var(--muted)', fontSize: 13, marginTop: 2 }}>{desc}</div>
      </div>
      <Switch on={on} onClick={onClick} />
    </div>
  );
}

function Ring({ value, label, color }: { value: number; label: string; color: string }) {
  const r = 44, c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div style={{ textAlign: 'center' }}>
      <svg width="118" height="118" viewBox="0 0 118 118">
        <circle cx="59" cy="59" r={r} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="10" />
        <circle cx="59" cy="59" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (pct / 100) * c}
          transform="rotate(-90 59 59)"
          style={{ transition: 'stroke-dashoffset .8s cubic-bezier(.22,1,.36,1)', filter: `drop-shadow(0 0 8px ${color})` }} />
        <text x="59" y="66" textAnchor="middle" fill="var(--text)" fontSize="24" fontWeight="800"
          style={{ fontFamily: "'JetBrains Mono', monospace", fontVariantNumeric: 'tabular-nums' }}>
          {pct.toFixed(0)}%
        </text>
      </svg>
      <div style={{ color: 'var(--muted)', fontWeight: 600, fontSize: 13 }}>{label}</div>
    </div>
  );
}

function LineChart({ data, color = '#22C55E', height = 150 }: { data: number[]; color?: string; height?: number }) {
  const w = 640, h = height, max = Math.max(90, ...data);
  const pts = data.map((v, i) => `${(i / Math.max(1, data.length - 1)) * w},${h - (v / max) * (h - 16) - 6}`).join(' ');
  const last = pts.split(' ').pop()?.split(',') ?? ['0', '0'];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height, display: 'block' }}>
      <defs>
        <linearGradient id={`g${color}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill={`url(#g${color})`} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round"
        style={{ filter: `drop-shadow(0 0 6px ${color})` }} />
      <circle cx={last[0]} cy={last[1]} r="4.5" fill={color} />
    </svg>
  );
}

const tempColor = (t: number | null) => (t == null ? 'var(--muted)' : t < 65 ? '#22C55E' : t <= 80 ? '#F59E0B' : '#EF4444');

export default function App() {
  const [view, setView] = useState<View>('dashboard');
  const [theme, setTheme] = useState<Theme>('snowing');
  const [boosted, setBoosted] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [iface, setIface] = useState('Wi-Fi');
  const [region, setRegion] = useState(REGIONS[0]);
  const [pings, setPings] = useState<number[]>(Array.from({ length: 60 }, () => 24 + Math.random() * 16));
  const [cpuHist, setCpuHist] = useState<number[]>(Array.from({ length: 60 }, () => 30 + Math.random() * 25));
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [dns, setDns] = useState<PingSample[]>([]);
  const [log, setLog] = useState<string[]>(['WahbX Tweaks ready. Snapshot is saved before any tweak.']);
  const [backups, setBackups] = useState(0);
  const [autoSwitch, setAutoSwitch] = useState(false);
  const [t, setT] = useState({
    windows: false, powerPlan: false, msi: false, throttling: false, scan: false,
    adapterPower: false, roaming: false, band: false, nagle: false, gameDvr: false, hags: false,
  });
  const [gameToggles, setGameToggles] = useState<Record<string, boolean>>(
    Object.fromEntries(GAMES.map((g) => [g.exe, true])),
  );
  const [running, setRunning] = useState<string[]>([]);

  const say = (m: string) => setLog((l) => [`${new Date().toLocaleTimeString()}  ${m}`, ...l].slice(0, 40));
  const activeCount = Object.values(t).filter(Boolean).length + (boosted ? 1 : 0);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    api.isAdmin().then(setAdmin);
    api.wifiInterfaces().then((list) => list[0] && setIface(list[0]));
  }, []);

  useEffect(() => {
    const id = setInterval(async () => {
      const s = await api.pingHost(region.host);
      setPings((p) => [...p.slice(-59), s.ok && s.ms ? s.ms : p[p.length - 1] + 40]);
    }, 2000);
    const statsId = setInterval(async () => {
      const st = await api2.systemStats();
      setStats(st);
      setCpuHist((p) => [...p.slice(-59), st.cpu_percent]);
      if (autoSwitch) void api2.laptopProfile(st.plugged_in);
    }, 5000);
    return () => { clearInterval(id); clearInterval(statsId); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, autoSwitch]);

  useEffect(() => {
    const id = setInterval(async () => {
      const procs = await api.runningProcesses();
      setRunning(procs);
      const gameOn = GAMES.some((g) => gameToggles[g.exe] && procs.includes(g.exe));
      if (gameOn && !boosted) void boost(true);
      if (!gameOn && boosted) void unboost(true);
    }, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boosted, gameToggles]);

  const pingStats = useMemo(() => {
    const avg = pings.reduce((a, b) => a + b, 0) / pings.length;
    const jitter = pings.slice(1).reduce((a, v, i) => a + Math.abs(v - pings[i]), 0) / (pings.length - 1);
    return { avg, jitter, max: Math.max(...pings) };
  }, [pings]);

  async function snapshot() {
    await api.createSnapshot(iface);
    setBackups((b) => b + 1);
    say('Backup snapshot saved. Revert All is available.');
  }

  async function boost(auto = false) {
    await snapshot();
    await api.setWifiAutoconfig(iface, false);
    await api.setAdapterPowerSaving(iface, true);
    await api2.applyPcBoost(true);
    setT((x) => ({ ...x, scan: true, adapterPower: true, windows: true, powerPlan: true, throttling: true }));
    setBoosted(true);
    say(auto ? 'Game detected: Match Mode ON.' : 'Boost locked in: scans blocked, Ultimate Performance, throttling off.');
  }

  async function unboost(auto = false) {
    await api.setWifiAutoconfig(iface, true);
    await api.setAdapterPowerSaving(iface, false);
    setT((x) => ({ ...x, scan: false, adapterPower: false }));
    setBoosted(false);
    say(auto ? 'Game closed: Wi-Fi scanning restored.' : 'Boost off. Normal Wi-Fi restored.');
  }

  async function toggle(key: keyof typeof t) {
    const next = !t[key];
    if (next) await snapshot();
    setT((x) => ({ ...x, [key]: next }));
    if (key === 'scan') await api.setWifiAutoconfig(iface, !next);
    else if (key === 'adapterPower') await api.setAdapterPowerSaving(iface, next);
    else if (key === 'roaming' || key === 'band')
      await api.setRoamingAndBand(iface, key === 'roaming' ? next : t.roaming, key === 'band' ? next : t.band);
    else if (key === 'nagle') await api.setGamingTweaks(next);
    else await api2.applyPcBoost(next);
    say(`${key} → ${next ? 'ON' : 'OFF'}`);
  }

  const optimizations: { key: keyof typeof t; title: string; desc: string }[] = [
    { key: 'windows', title: 'General Windows Optimizations', desc: 'Responsiveness, Game DVR off, mouse acceleration off' },
    { key: 'powerPlan', title: 'Optimize Windows Power Plan', desc: 'Ultimate Performance, core parking disabled' },
    { key: 'msi', title: 'Optimize Message Signal Interrupts (MSI)', desc: 'Lower interrupt latency for GPU and network' },
    { key: 'throttling', title: 'Disable Power Throttling', desc: 'PowerThrottlingOff + NetworkThrottlingIndex max' },
    { key: 'scan', title: 'Wi-Fi Background Scan Blocker', desc: 'Stops the 60s Windows scan ping spike' },
    { key: 'gameDvr', title: 'Disable Xbox Game DVR', desc: 'No background recording while you play' },
    { key: 'hags', title: 'Hardware GPU Scheduling', desc: 'HAGS on for lower frame latency' },
  ];

  const flakes = Array.from({ length: 90 }, (_, i) => ({
    left: (i * 37.7) % 100,
    size: 2 + (i % 4),
    duration: 7 + (i % 9),
    delay: -(i % 12),
    opacity: 0.35 + ((i * 13) % 60) / 100,
  }));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      {theme === 'snowing' && (
        <div className="snow-layer" aria-hidden>
          {flakes.map((f, i) => (
            <span key={i} className="snowflake" style={{
              left: `${f.left}%`, width: f.size, height: f.size, opacity: f.opacity,
              animationDuration: `${f.duration}s`, animationDelay: `${f.delay}s`,
            }} />
          ))}
        </div>
      )}
      <header data-tauri-drag-region style={{ height: 48, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', borderBottom: '1px solid var(--border)', background: 'var(--sidebar)' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <img src="/logo.png" alt="WahbX" style={{ width: 34, height: 34, borderRadius: 8, pointerEvents: 'none' }} />
          <strong style={{ pointerEvents: 'none' }}>WahbX Tweaks</strong>
          <span className="mono" style={{ fontSize: 11, color: boosted ? '#22C55E' : 'var(--muted)' }}>
            ● {boosted ? 'PROTECTED' : 'IDLE'}{admin ? '' : ' · MONITOR ONLY'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="btn" style={{ padding: '6px 10px' }} title="Minimize" onClick={() => getCurrentWindow().minimize()}><Minus size={16} strokeWidth={1.75} /></button>
          <button className="btn" style={{ padding: '6px 10px' }} title="Maximize" onClick={() => getCurrentWindow().toggleMaximize()}><Square size={14} strokeWidth={1.75} /></button>
          <button className="btn" style={{ padding: '6px 10px' }} title="Close" onClick={() => getCurrentWindow().close()}><X size={16} strokeWidth={1.75} /></button>
        </div>
      </header>

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <aside style={{ width: 76, padding: '14px 10px', background: 'var(--sidebar)', borderRight: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {NAV.map((n) => (
            <button key={n.id} title={n.label} onClick={() => setView(n.id)}
              style={{
                position: 'relative', height: 52, borderRadius: 14, cursor: 'pointer', fontSize: 21,
                border: '1px solid ' + (view === n.id ? 'rgba(47,124,255,.5)' : 'transparent'),
                background: view === n.id ? 'rgba(47,124,255,.14)' : 'transparent',
                color: view === n.id ? '#fff' : 'var(--muted)', transition: 'all .25s ease',
              }}>
              {view === n.id && <span style={{ position: 'absolute', left: -10, top: 12, bottom: 12, width: 3, borderRadius: 3, background: '#2F7CFF', boxShadow: '0 0 12px #2F7CFF' }} />}
              <n.Icon size={22} strokeWidth={1.75} />
            </button>
          ))}
        </aside>

        <main key={view} className="view-enter" style={{ flex: 1, padding: 24, overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
            <h1 style={{ margin: 0, fontSize: 25 }}>{NAV.find((n) => n.id === view)?.label}</h1>
            <select value={region.name} onChange={(e) => setRegion(REGIONS.find((r) => r.name === e.target.value) ?? REGIONS[0])}>
              {REGIONS.map((r) => <option key={r.name}>{r.name}</option>)}
            </select>
          </div>

          {view === 'dashboard' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 1fr', gap: 16, alignItems: 'start' }}>
              <div style={{ display: 'grid', gap: 16 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12 }}>
                  {[
                    { n: activeCount, label: 'Optimizations Active', btn: 'View Optimizations', go: 'pc' as View, color: '#22C55E' },
                    { n: 7 - activeCount > 0 ? 7 - activeCount : 0, label: 'Boosts Available', btn: 'View Boosts', go: 'wifi' as View, color: '#94A3B8' },
                    { n: Object.values(gameToggles).filter(Boolean).length, label: 'Games Configured', btn: 'View Games', go: 'games' as View, color: '#22C55E' },
                  ].map((c) => (
                    <section key={c.label} className="card" style={{ padding: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ width: 12, height: 12, borderRadius: '50%', background: c.color, boxShadow: `0 0 12px ${c.color}` }} />
                        <span className="mono" style={{ fontSize: 26, fontWeight: 800 }}>{c.n}</span>
                      </div>
                      <div style={{ color: 'var(--muted)', fontSize: 13, margin: '6px 0 12px' }}>{c.label}</div>
                      <button className="btn" onClick={() => setView(c.go)}>{c.btn}</button>
                    </section>
                  ))}
                </div>

                <section className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>Your Optimizations</strong>
                    <button className="btn" onClick={() => setView('backup')}>Manage Presets · {backups} backups</button>
                  </div>
                  <div style={{ maxHeight: 380, overflowY: 'auto' }}>
                    {optimizations.map((o) => (
                      <Row key={o.key} title={o.title} desc={o.desc} on={t[o.key]} onClick={() => toggle(o.key)} />
                    ))}
                  </div>
                  <button className={`btn btn-primary ${boosted ? 'pulse-ring' : ''}`}
                    style={{ width: '100%', marginTop: 16, padding: 15, fontSize: 16, borderRadius: 999 }}
                    onClick={() => (boosted ? unboost() : boost())}>
                    {boosted ? '● MATCH MODE ACTIVE' : ' BOOST NOW'}
                  </button>
                </section>
              </div>

              <div style={{ display: 'grid', gap: 16 }}>
                <section className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>Live CPU Usage</strong>
                    <span className="mono" style={{ color: 'var(--muted)' }}>
                      ping {pingStats.avg.toFixed(0)}ms · jitter {pingStats.jitter.toFixed(1)}ms
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                    <div style={{ flex: 1 }}><LineChart data={cpuHist} /></div>
                    <Ring value={stats?.cpu_percent ?? 0} label="CPU" color="#22C55E" />
                  </div>
                </section>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <section className="card" style={{ display: 'grid', placeItems: 'center' }}>
                    <Ring value={stats?.gpu_percent ?? 0} label="GPU Usage" color="#2F7CFF" />
                  </section>
                  <section className="card" style={{ display: 'grid', placeItems: 'center' }}>
                    <Ring value={stats?.ram_percent ?? 0} label="RAM Usage" color="#F59E0B" />
                  </section>
                </div>

                <section className="card">
                  <strong>Shortcuts</strong>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, marginTop: 12 }}>
                    <button className="btn" onClick={() => setView('backup')}> Backup<br /><span className="mono">{backups}</span></button>
                    <button className="btn" onClick={() => setView('games')}> Quick Game Launch</button>
                    <button className="btn" onClick={() => boost()}> Auto-Boost</button>
                    <button className="btn" onClick={() => setView('backup')}>? Help / Logs</button>
                  </div>
                </section>
              </div>
            </div>
          )}

          {view === 'pc' && (
            <section className="card">
              {optimizations.map((o) => (
                <Row key={o.key} title={o.title} desc={o.desc} on={t[o.key]} onClick={() => toggle(o.key)} />
              ))}
              <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
                <button className="btn" onClick={async () => { await snapshot(); await api2.cleanSystem(); say('RAM/temp/shader cache cleaned.'); }}>RAM + Temp Cleaner</button>
                <button className="btn btn-primary" onClick={() => boost()}>Apply All Boosts</button>
              </div>
            </section>
          )}

          {view === 'laptop' && (
            <div style={{ display: 'grid', gap: 16 }}>
              <section className="card">
                <strong> Laptop Turbo · Plugged-In Gaming</strong>
                <p style={{ color: 'var(--muted)' }}>Ultimate Performance, CPU min/max 100%, PCIe/USB power saving off, Wi-Fi Maximum Performance.</p>
                <button className="btn btn-primary" onClick={async () => { await snapshot(); await api2.laptopProfile(true); await api.setAdapterPowerSaving(iface, true); say('Laptop Turbo ON.'); }}>Activate Turbo</button>
              </section>
              <section className="card">
                <strong> Battery Saver · Unplugged</strong>
                <p style={{ color: 'var(--muted)' }}>
                  Power Saver plan, CPU capped at 70% for less heat and fan noise.
                  Battery: <span className="mono">{stats?.battery_percent?.toFixed(0) ?? '—'}%</span> · {stats?.plugged_in ? 'Plugged in' : 'On battery'}
                </p>
                <button className="btn" onClick={async () => { await snapshot(); await api2.laptopProfile(false); say('Battery Saver ON.'); }}>Activate Saver</button>
                <Row title="Auto-Switch on Charger Plug/Unplug" desc="Turbo when plugged, Saver on battery" on={autoSwitch} onClick={() => setAutoSwitch(!autoSwitch)} />
              </section>
            </div>
          )}

          {view === 'wifi' && (
            <div style={{ display: 'grid', gap: 16 }}>
              <section className="card">
                <strong>Live ping · {region.name}</strong>
                <LineChart data={pings} color={pingStats.avg < 40 ? '#22C55E' : pingStats.avg < 80 ? '#F59E0B' : '#EF4444'} />
                <div className="mono" style={{ color: 'var(--muted)' }}>
                  avg {pingStats.avg.toFixed(0)}ms · jitter {pingStats.jitter.toFixed(1)}ms · worst {pingStats.max.toFixed(0)}ms
                </div>
              </section>
              <section className="card">
                <Row title="Background Scan Blocker" desc="netsh wlan set autoconfig enabled=no" on={t.scan} onClick={() => toggle('scan')} />
                <Row title="Adapter Maximum Performance" desc="Never turn Wi-Fi off to save power" on={t.adapterPower} onClick={() => toggle('adapterPower')} />
                <Row title="Roaming Aggressiveness: Lowest" desc="Stop hunting other access points" on={t.roaming} onClick={() => toggle('roaming')} />
                <Row title="Prefer 5 GHz" desc="Cleaner, faster band" on={t.band} onClick={() => toggle('band')} />
                <Row title="Nagle / Network Throttling Off" desc="Lower TCP latency" on={t.nagle} onClick={() => toggle('nagle')} />
                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                  <button className="btn" onClick={async () => { await api.flushNetwork(false); say('DNS flushed.'); }}>Flush DNS</button>
                  <button className="btn" onClick={async () => { await api.flushNetwork(true); say('Network stack reset. Restart recommended.'); }}>Reset Stack</button>
                  <button className="btn" onClick={async () => setDns(await api.benchmarkDns())}>Benchmark DNS</button>
                </div>
                {dns.map((d) => (
                  <div key={d.host} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                    <span className="mono">{d.host}</span>
                    <span className="mono">{d.ms ? `${d.ms.toFixed(0)}ms` : 'timeout'}</span>
                    <button className="btn" onClick={async () => { await snapshot(); await api.applyDns(iface, d.host); say(`DNS → ${d.host}`); }}>Apply</button>
                  </div>
                ))}
              </section>
            </div>
          )}

          {view === 'temps' && (
            <div style={{ display: 'grid', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12 }}>
                {[
                  { label: 'CPU Package', value: stats?.cpu_temp ?? null },
                  { label: 'GPU Core', value: stats?.gpu_temp ?? null },
                  { label: 'SSD / NVMe', value: stats?.ssd_temp ?? null },
                ].map((s) => (
                  <section key={s.label} className="card" style={{ textAlign: 'center' }}>
                    <div className="mono" style={{ fontSize: 38, fontWeight: 800, color: tempColor(s.value) }}>
                      {s.value == null ? '—' : `${s.value.toFixed(0)}°C`}
                    </div>
                    <div style={{ color: 'var(--muted)' }}>{s.label}</div>
                    <div style={{ fontSize: 12, color: tempColor(s.value) }}>
                      {s.value == null ? 'Sensor not exposed by this PC' : s.value < 65 ? 'Cool' : s.value <= 80 ? 'Warm' : 'Hot · throttling risk'}
                    </div>
                  </section>
                ))}
              </div>
              <section className="card">
                <strong>CPU load history</strong>
                <LineChart data={cpuHist} />
                {(stats?.cpu_temp ?? 0) > 80 && (
                  <button className="btn btn-primary" onClick={async () => { await api2.laptopProfile(false); say('Cooler profile applied.'); }}>
                    Too hot: switch to cooler profile
                  </button>
                )}
                <p style={{ color: 'var(--muted)', fontSize: 13 }}>
                  Sensors via WMI / nvidia-smi / storage reliability counters. Some laptops hide CPU/GPU temps without LibreHardwareMonitor running.
                </p>
              </section>
            </div>
          )}

          {view === 'games' && (
            <section className="card">
              <p style={{ color: 'var(--muted)', marginTop: 0 }}>Match Mode auto-activates on launch and reverts on exit.</p>
              {GAMES.map((g) => (
                <Row key={g.exe} title={`${g.name}${running.includes(g.exe) ? ' · running' : ''}`} desc={g.exe}
                  on={!!gameToggles[g.exe]}
                  onClick={() => setGameToggles((x) => ({ ...x, [g.exe]: !x[g.exe] }))} />
              ))}
            </section>
          )}

          {view === 'backup' && (
            <div style={{ display: 'grid', gap: 16 }}>
              <section className="card">
                <strong> Backup & Restore · {backups} snapshots</strong>
                <p style={{ color: 'var(--muted)' }}>A JSON snapshot is saved before every tweak. Revert All restores Wi-Fi, DNS, power plan and gaming tweaks.</p>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button className="btn" onClick={snapshot}>Save Snapshot</button>
                  <button className="btn" onClick={async () => { const r = await api2.createRestorePoint(); say(r.ok ? 'Windows restore point created.' : 'Restore point needs System Protection enabled.'); }}>Windows Restore Point</button>
                  <button className="btn btn-primary" onClick={async () => { await api.restoreSnapshot(); setBoosted(false); say('All tweaks reverted.'); }}>Revert All</button>
                </div>
              </section>
              <section className="card mono" style={{ fontSize: 13, lineHeight: 1.9 }}>
                <strong style={{ fontFamily: 'Inter' }}>Logs</strong>
                {log.map((l, i) => <div key={i} style={{ color: 'var(--muted)' }}>{l}</div>)}
              </section>
            </div>
          )}

          {view === 'settings' && (
            <section className="card">
              <strong>Themes</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 12, marginTop: 14 }}>
                {([
                  ['obsidian', 'Hone Navy (Default)'],
                  ['stealth', 'Stealth Monochrome'],
                  ['cyber', 'Cyber Midnight'],
                  ['daylight', 'Clean Daylight'],
                  ['snowing', 'Snowing · Black & Purple'],
                ] as [Theme, string][]).map(([id, name]) => (
                  <button key={id} className="btn" style={{ textAlign: 'left', borderColor: theme === id ? '#2F7CFF' : undefined }}
                    onClick={() => setTheme(id)}>{name}</button>
                ))}
              </div>
              <p style={{ color: 'var(--muted)' }}>
                {admin ? 'Running as Administrator.' : 'Monitor Only: relaunch as Administrator to apply tweaks.'}
              </p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
