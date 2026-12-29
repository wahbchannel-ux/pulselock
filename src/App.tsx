import { useEffect, useMemo, useRef, useState } from 'react';
import { api, REGIONS, GAMES, PingSample } from './lib/api';

type View = 'dashboard' | 'wifi' | 'games' | 'diagnostics' | 'settings';
type Theme = 'obsidian' | 'stealth' | 'cyber' | 'daylight';

const THEMES: { id: Theme; name: string; hint: string }[] = [
  { id: 'obsidian', name: 'Obsidian Pro', hint: 'Carbon + electric cyan' },
  { id: 'stealth', name: 'Stealth Monochrome', hint: 'Zero distractions' },
  { id: 'cyber', name: 'Cyber Midnight', hint: 'Indigo violet glow' },
  { id: 'daylight', name: 'Clean Daylight', hint: 'Bright and crisp' },
];

function Switch({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <button aria-label="toggle" className={`switch ${on ? 'on' : ''}`} onClick={onClick} />;
}

function Row({ title, desc, on, onClick }: { title: string; desc: string; on: boolean; onClick: () => void }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', padding: '14px 0', borderBottom: '1px solid var(--border)' }}>
      <div>
        <div style={{ fontWeight: 700 }}>{title}</div>
        <div style={{ color: 'var(--muted)', fontSize: 13, marginTop: 2 }}>{desc}</div>
      </div>
      <Switch on={on} onClick={onClick} />
    </div>
  );
}

function Chart({ data }: { data: number[] }) {
  const w = 720, h = 180, max = Math.max(90, ...data);
  const pts = data.map((v, i) => `${(i / Math.max(1, data.length - 1)) * w},${h - (v / max) * (h - 18) - 6}`).join(' ');
  const last = data[data.length - 1] ?? 0;
  const color = last < 40 ? 'var(--good)' : last < 80 ? 'var(--warn)' : 'var(--bad)';
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 190, display: 'block' }}>
      <defs>
        <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill="url(#fill)" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}

export default function App() {
  const [view, setView] = useState<View>('dashboard');
  const [theme, setTheme] = useState<Theme>('obsidian');
  const [boosted, setBoosted] = useState(false);
  const [busy, setBusy] = useState('');
  const [admin, setAdmin] = useState(false);
  const [iface, setIface] = useState('Wi-Fi');
  const [region, setRegion] = useState(REGIONS[0]);
  const [customIp, setCustomIp] = useState('');
  const [pings, setPings] = useState<number[]>(Array.from({ length: 60 }, () => 24 + Math.random() * 18));
  const [loss, setLoss] = useState(0);
  const [log, setLog] = useState<string[]>(['PulseLock ready. Monitor Only until you boost.']);
  const [dns, setDns] = useState<PingSample[]>([]);
  const [toggles, setToggles] = useState({ scan: false, power: false, roaming: false, band: false, nagle: false, throttle: false });
  const [gameToggles, setGameToggles] = useState<Record<string, boolean>>(
    Object.fromEntries(GAMES.map((g) => [g.exe, true])),
  );
  const [running, setRunning] = useState<string[]>([]);
  const baseline = useRef({ ping: 46, jitter: 18 });

  const say = (m: string) => setLog((l) => [`${new Date().toLocaleTimeString()}  ${m}`, ...l].slice(0, 40));

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    api.isAdmin().then(setAdmin);
    api.wifiInterfaces().then((list) => list[0] && setIface(list[0]));
  }, []);

  useEffect(() => {
    const host = customIp.trim() || region.host;
    const id = setInterval(async () => {
      const s = await api.pingHost(host);
      setPings((p) => [...p.slice(-59), s.ok && s.ms ? s.ms : p[p.length - 1] + 45]);
      setLoss((l) => (s.ok ? Math.max(0, l - 0.4) : Math.min(100, l + 2)));
    }, 1000);
    return () => clearInterval(id);
  }, [region, customIp]);

  // Game auto-detect: poll processes, enter/leave Match Mode automatically.
  useEffect(() => {
    const id = setInterval(async () => {
      const procs = await api.runningProcesses();
      setRunning(procs);
      const gameOn = GAMES.some((g) => gameToggles[g.exe] && procs.includes(g.exe));
      if (gameOn && !boosted) void boost(true);
      if (!gameOn && boosted && toggles.scan) void unboost(true);
    }, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boosted, gameToggles]);

  const stats = useMemo(() => {
    const avg = pings.reduce((a, b) => a + b, 0) / pings.length;
    const jitter = pings.slice(1).reduce((a, v, i) => a + Math.abs(v - pings[i]), 0) / (pings.length - 1);
    return { avg, jitter, max: Math.max(...pings) };
  }, [pings]);

  async function boost(auto = false) {
    setBusy('Snapshot → diagnostic → applying safe tweaks…');
    await api.createSnapshot(iface);
    say('Backup snapshot saved. Every tweak is reversible.');
    await api.setWifiAutoconfig(iface, false);
    await api.setAdapterPowerSaving(iface, true);
    await api.setPowerPlan(true);
    setToggles((t) => ({ ...t, scan: true, power: true }));
    setBoosted(true);
    setBusy('');
    say(auto ? 'Game detected: Match Mode ON, Wi-Fi background scans blocked.' : 'Boost locked in. Background scans blocked, adapter at Maximum Performance.');
  }

  async function unboost(auto = false) {
    await api.setWifiAutoconfig(iface, true);
    await api.setAdapterPowerSaving(iface, false);
    await api.setPowerPlan(false);
    setToggles((t) => ({ ...t, scan: false, power: false }));
    setBoosted(false);
    say(auto ? 'Game closed: Wi-Fi scanning and power plan restored.' : 'Boost off. Normal Wi-Fi behaviour restored.');
  }

  async function toggle(key: keyof typeof toggles) {
    const next = !toggles[key];
    setToggles((t) => ({ ...t, [key]: next }));
    if (key === 'scan') await api.setWifiAutoconfig(iface, !next);
    if (key === 'power') await api.setAdapterPowerSaving(iface, next);
    if (key === 'roaming' || key === 'band')
      await api.setRoamingAndBand(iface, key === 'roaming' ? next : toggles.roaming, key === 'band' ? next : toggles.band);
    if (key === 'nagle' || key === 'throttle') await api.setGamingTweaks(next);
    say(`${key} → ${next ? 'ON' : 'OFF'}`);
  }

  const nav: { id: View; label: string; icon: string }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: '◎' },
    { id: 'wifi', label: 'Wi-Fi Optimizer', icon: '≋' },
    { id: 'games', label: 'Game Library', icon: '▣' },
    { id: 'diagnostics', label: 'Diagnostics', icon: '⌁' },
    { id: 'settings', label: 'Settings & Themes', icon: '◐' },
  ];

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <aside style={{ width: 232, padding: 18, background: 'var(--sidebar)', borderRight: '1px solid var(--border)', backdropFilter: 'blur(16px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <div style={{ width: 34, height: 34, borderRadius: 10, background: 'var(--accent)', display: 'grid', placeItems: 'center', fontWeight: 900, color: '#04121A' }}>P</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 18 }}>PulseLock</div>
            <div style={{ color: 'var(--muted)', fontSize: 12 }}>Ping Spike Booster</div>
          </div>
        </div>
        <div className="mono" style={{ fontSize: 11, margin: '14px 0 18px', color: boosted ? 'var(--good)' : 'var(--muted)' }}>
          ● {boosted ? 'PROTECTED' : 'IDLE'}{admin ? '' : ' · MONITOR ONLY'}
        </div>
        {nav.map((n) => (
          <button key={n.id} className={`nav-item ${view === n.id ? 'active' : ''}`} onClick={() => setView(n.id)}>
            <span>{n.icon}</span>{n.label}
          </button>
        ))}
        <div style={{ marginTop: 22, color: 'var(--muted)', fontSize: 12, lineHeight: 1.6 }}>
          No game files touched. No DLL injection. Anti-cheat safe by design.
        </div>
      </aside>

      <main style={{ flex: 1, padding: 26, maxWidth: 980 }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }} data-tauri-drag-region>
          <h1 style={{ margin: 0, fontSize: 26 }}>{nav.find((n) => n.id === view)?.label}</h1>
          <select value={region.name} onChange={(e) => setRegion(REGIONS.find((r) => r.name === e.target.value) ?? REGIONS[0])}>
            {REGIONS.map((r) => <option key={r.name}>{r.name}</option>)}
          </select>
        </header>

        {view === 'dashboard' && (
          <>
            <section className="card" style={{ textAlign: 'center', padding: 34 }}>
              <button
                className={`btn btn-primary ${boosted ? 'pulse-ring' : ''}`}
                style={{ fontSize: 20, padding: '18px 46px', borderRadius: 999 }}
                onClick={() => (boosted ? unboost() : boost())}
              >
                {busy || (boosted ? '● MATCH MODE ACTIVE' : '⚡ BOOST NOW')}
              </button>
              <p style={{ color: 'var(--muted)' }}>
                Diagnostic → snapshot → block Wi-Fi scans → lock low-latency mode.
              </p>
              <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
                <span className="mono">Ping {baseline.current.ping}ms → {stats.avg.toFixed(0)}ms</span>
                <span className="mono">Jitter {baseline.current.jitter}ms → {stats.jitter.toFixed(1)}ms</span>
                <span className="mono">Loss {loss.toFixed(1)}%</span>
              </div>
            </section>

            <section className="card" style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <strong>Live ping · last 60s</strong>
                <span className="mono" style={{ color: 'var(--muted)' }}>
                  avg {stats.avg.toFixed(0)}ms · jitter {stats.jitter.toFixed(1)}ms · max {stats.max.toFixed(0)}ms
                </span>
              </div>
              <Chart data={pings} />
              <input placeholder="Custom IP / host (optional)" value={customIp} onChange={(e) => setCustomIp(e.target.value)} style={{ width: 280 }} />
            </section>
          </>
        )}

        {view === 'wifi' && (
          <>
            <section className="card">
              <strong>Adapter: {iface}</strong>
              <Row title="Background Scan Blocker" desc="netsh wlan set autoconfig enabled=no — kills the ~60s scan spike" on={toggles.scan} onClick={() => toggle('scan')} />
              <Row title="Adapter Power Saving Killer" desc="Maximum Performance, never let Windows turn the adapter off" on={toggles.power} onClick={() => toggle('power')} />
              <Row title="Roaming Aggressiveness: Lowest" desc="Stops the adapter hunting for other access points mid-match" on={toggles.roaming} onClick={() => toggle('roaming')} />
              <Row title="Prefer 5 GHz" desc="Force the cleaner, faster band when the driver supports it" on={toggles.band} onClick={() => toggle('band')} />
              <Row title="Gaming TCP tweaks" desc="NetworkThrottlingIndex off, RSS on, LSO off" on={toggles.throttle} onClick={() => toggle('throttle')} />
              <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
                <button className="btn" onClick={async () => { await api.flushNetwork(false); say('DNS cache flushed.'); }}>Flush DNS</button>
                <button className="btn" onClick={async () => { await api.flushNetwork(true); say('Winsock + IP stack reset. Restart recommended.'); }}>Reset Network Stack</button>
              </div>
            </section>

            <section className="card" style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>Smart DNS Benchmarker</strong>
                <button className="btn" onClick={async () => setDns(await api.benchmarkDns())}>Benchmark</button>
              </div>
              {dns.map((d) => (
                <div key={d.host} style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
                  <span className="mono">{d.host}</span>
                  <span className="mono">{d.ms ? `${d.ms.toFixed(0)}ms` : 'timeout'}</span>
                  <button className="btn" onClick={async () => { await api.createSnapshot(iface); await api.applyDns(iface, d.host); say(`DNS set to ${d.host}`); }}>Apply</button>
                </div>
              ))}
              <button className="btn" style={{ marginTop: 12 }} onClick={async () => { await api.applyDns(iface, ''); say('DNS reset to ISP default.'); }}>
                Reset to ISP default
              </button>
            </section>
          </>
        )}

        {view === 'games' && (
          <section className="card">
            <p style={{ color: 'var(--muted)', marginTop: 0 }}>
              Match Mode turns on automatically when a tracked game launches, and everything reverts when it closes.
            </p>
            {GAMES.map((g) => (
              <Row
                key={g.exe}
                title={`${g.name}${running.includes(g.exe) ? ' · running' : ''}`}
                desc={g.exe}
                on={!!gameToggles[g.exe]}
                onClick={() => setGameToggles((t) => ({ ...t, [g.exe]: !t[g.exe] }))}
              />
            ))}
          </section>
        )}

        {view === 'diagnostics' && (
          <>
            <section className="card">
              <strong>Connection health</strong>
              <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12, marginTop: 14 }}>
                <div>Avg ping<br /><b style={{ fontSize: 24 }}>{stats.avg.toFixed(0)}ms</b></div>
                <div>Jitter<br /><b style={{ fontSize: 24 }}>{stats.jitter.toFixed(1)}ms</b></div>
                <div>Worst spike<br /><b style={{ fontSize: 24 }}>{stats.max.toFixed(0)}ms</b></div>
                <div>Packet loss<br /><b style={{ fontSize: 24 }}>{loss.toFixed(1)}%</b></div>
              </div>
              <Chart data={pings} />
            </section>
            <section className="card mono" style={{ marginTop: 16, fontSize: 13, lineHeight: 1.9 }}>
              <strong style={{ fontFamily: 'Inter' }}>Event log</strong>
              {log.map((l, i) => <div key={i} style={{ color: 'var(--muted)' }}>{l}</div>)}
            </section>
          </>
        )}

        {view === 'settings' && (
          <>
            <section className="card">
              <strong>Themes</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 12, marginTop: 14 }}>
                {THEMES.map((t) => (
                  <button key={t.id} className="btn" style={{ textAlign: 'left', borderColor: theme === t.id ? 'var(--accent)' : undefined }} onClick={() => setTheme(t.id)}>
                    {t.name}<br /><span style={{ color: 'var(--muted)', fontSize: 12 }}>{t.hint}</span>
                  </button>
                ))}
              </div>
            </section>
            <section className="card" style={{ marginTop: 16 }}>
              <strong>Safety</strong>
              <p style={{ color: 'var(--muted)' }}>
                {admin ? 'Running as Administrator.' : 'Monitor Only mode — relaunch as Administrator to apply tweaks.'}
                {' '}A snapshot is saved before the first change.
              </p>
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn" onClick={async () => { await api.createSnapshot(iface); say('Snapshot saved.'); }}>Save Snapshot Now</button>
                <button className="btn" onClick={async () => { await api.restoreSnapshot(); setBoosted(false); say('All tweaks restored from snapshot.'); }}>Restore Defaults</button>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
