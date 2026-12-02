import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { tokens, fs } from '../theme';
import { Icon } from './Icons';
import { INSET_BOTTOM_MIN } from '../platform';
import { getLevel } from '../recorder';
import { smoothLevel, pushLevel } from '../waveform';

export function Avatar({ kid, size = 32, ring = false }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: size,
      background: kid.color, color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontFamily: tokens.sans, fontWeight: 600, fontSize: size * 0.4,
      boxShadow: ring ? `0 0 0 3px ${tokens.surface}, 0 0 0 4.5px ${kid.color}` : 'none',
      flexShrink: 0, letterSpacing: 0.2,
    }}>{kid.initials}</div>
  );
}

export function Chip({ active, onClick, children, dot, dense, style = {} }) {
  return (
    <button onClick={onClick} style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      padding: dense ? '6px 11px' : '9px 14px', borderRadius: 999,
      background: active ? tokens.primary : tokens.surface,
      color: active ? '#fff' : tokens.ink,
      border: `1px solid ${active ? tokens.primary : tokens.line}`,
      fontFamily: tokens.sans, fontSize: fs(14), fontWeight: active ? 600 : 500,
      cursor: 'pointer', transition: 'all .15s',
      boxShadow: active ? `0 0 0 3px ${tokens.primarySoft}` : 'none',
      ...style,
    }}>
      {dot && <span style={{ width: 7, height: 7, borderRadius: 7, background: dot }}/>}
      {children}
    </button>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel, cancelLabel, danger, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div
      onClick={onCancel}
      style={{
        position: 'fixed', inset: 0, zIndex: 100,
        background: 'rgba(11,29,58,0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 24, animation: 'pg-fade-in .15s ease-out',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: tokens.surface, borderRadius: 20, padding: 22,
          maxWidth: 340, width: '100%',
          boxShadow: '0 20px 50px rgba(11,29,58,0.25)',
          border: `1px solid ${tokens.line}`,
        }}
      >
        <div style={{ ...tokens.type.h3, color: tokens.ink, marginBottom: 8 }}>{title}</div>
        {body && (
          <div style={{ ...tokens.type.body, color: tokens.ink2, marginBottom: 18 }}>{body}</div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onCancel} style={{
            flex: 1, padding: '12px 16px', borderRadius: 12,
            border: `1px solid ${tokens.line}`, background: tokens.surface,
            color: tokens.ink, fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 600,
            cursor: 'pointer',
          }}>{cancelLabel}</button>
          <button onClick={onConfirm} style={{
            flex: 1, padding: '12px 16px', borderRadius: 12, border: 'none',
            background: danger ? tokens.danger : tokens.primary,
            color: '#fff', fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 600,
            cursor: 'pointer',
          }}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

export function Card({ children, style = {}, pad = 16 }) {
  return (
    <div style={{
      background: tokens.surface, borderRadius: 20, padding: pad,
      border: `1px solid ${tokens.line}`,
      ...style,
    }}>{children}</div>
  );
}

export function Label({ children, hint }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
      <div style={{
        fontFamily: tokens.sans, fontSize: fs(12), fontWeight: 600,
        color: tokens.ink2, letterSpacing: 0.8, textTransform: 'uppercase',
      }}>{children}</div>
      {hint && <div style={{ fontFamily: tokens.sans, fontSize: fs(11), color: tokens.ink3 }}>{hint}</div>}
    </div>
  );
}

// Below this, LiveWaveform shows the same flat/quiet look as full silence.
const WAVEFORM_SILENT_FLOOR = 0.12;
// Raw mic RMS runs low (normal speech rarely tops ~0.2-0.3); boost it so the
// bars use their full range for a WhatsApp-style jump on speech.
const WAVEFORM_GAIN = 4;
const WAVEFORM_TICK_MS = 33; // ~30fps

export function LiveWaveform({ active, bars = 34, height = 56, color = tokens.primary }) {
  const [seed, setSeed] = useState(0);
  // True once a real mic level has been read; stays false (and we keep the
  // old fake animation) if the AnalyserNode couldn't be created.
  const [liveMode, setLiveMode] = useState(false);
  const [levels, setLevels] = useState(() => new Array(bars).fill(WAVEFORM_SILENT_FLOOR));
  const smoothedRef = useRef(WAVEFORM_SILENT_FLOOR);

  useEffect(() => {
    if (!active) { setLiveMode(false); return; }
    smoothedRef.current = WAVEFORM_SILENT_FLOOR;
    setLevels(new Array(bars).fill(WAVEFORM_SILENT_FLOOR));
    setLiveMode(false);
    const t = setInterval(() => {
      const raw = getLevel();
      if (raw === null) {
        setSeed((s) => s + 1); // no level meter: keep the fallback animation moving
        return;
      }
      setLiveMode(true);
      smoothedRef.current = smoothLevel(smoothedRef.current, Math.min(1, raw * WAVEFORM_GAIN), 0.35);
      const h = WAVEFORM_SILENT_FLOOR + smoothedRef.current * (1 - WAVEFORM_SILENT_FLOOR);
      setLevels((prev) => pushLevel(prev, h));
    }, WAVEFORM_TICK_MS);
    return () => clearInterval(t);
  }, [active, bars]);

  const fakeHeights = useMemo(() => {
    const arr = [];
    for (let i = 0; i < bars; i++) {
      const base = 0.22 + 0.78 * Math.abs(Math.sin((i + seed * 0.6) * 0.55) * Math.cos(i * 0.31 + seed * 0.2));
      arr.push(active ? base : 0.18 + 0.08 * Math.sin(i * 0.8));
    }
    return arr;
  }, [seed, bars, active]);

  const heights = liveMode ? levels : fakeHeights;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 3, height, width: '100%' }}>
      {heights.map((h, i) => (
        <div key={i} style={{
          flex: 1, height: `${h * 100}%`, borderRadius: 3,
          background: color, opacity: active ? 0.35 + h * 0.65 : 0.28,
          transition: 'height .12s ease',
        }}/>
      ))}
    </div>
  );
}

export function MicButton({ recording, onStart, onStop, size = 164, disabled = false }) {
  const rings = [0, 1, 2];
  const handleStart = () => { if (!disabled) onStart(); };
  const handleStop = () => { if (!disabled) onStop(); };
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      {recording && !disabled && rings.map((i) => (
        <div key={i} style={{
          position: 'absolute', inset: 0, borderRadius: size,
          border: `1.5px solid ${tokens.primary}`,
          animation: `pg-ring 1.8s ease-out ${i * 0.6}s infinite`,
          opacity: 0.6, pointerEvents: 'none',
        }}/>
      ))}
      <button
        disabled={disabled}
        onMouseDown={handleStart} onMouseUp={handleStop}
        onTouchStart={(e) => { e.preventDefault(); handleStart(); }}
        onTouchEnd={(e) => { e.preventDefault(); handleStop(); }}
        onMouseLeave={() => { if (recording && !disabled) onStop(); }}
        style={{
          width: size, height: size, borderRadius: size, border: 'none',
          cursor: disabled ? 'not-allowed' : 'pointer', padding: 0, position: 'relative',
          background: disabled
            ? tokens.surfaceAlt
            : recording
              ? `radial-gradient(circle at 35% 30%, ${tokens.primary} 0%, ${tokens.primaryInk} 80%)`
              : `radial-gradient(circle at 35% 30%, ${tokens.primary} 0%, ${tokens.primaryInk} 90%)`,
          boxShadow: disabled
            ? 'none'
            : recording
              ? `0 18px 38px ${tokens.primary}55, inset 0 2px 4px rgba(255,255,255,0.3)`
              : `0 14px 28px ${tokens.primary}40, inset 0 2px 4px rgba(255,255,255,0.3)`,
          transition: 'transform .1s ease',
          transform: recording && !disabled ? 'scale(0.97)' : 'scale(1)',
          color: disabled ? tokens.ink3 : '#fff',
          opacity: disabled ? 0.6 : 1,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Icon.Mic s={size * 0.36} c={disabled ? tokens.ink3 : '#fff'}/>
      </button>
    </div>
  );
}

export function Segmented({ options, value, onChange, style = {} }) {
  return (
    <div style={{
      display: 'inline-flex', background: tokens.surfaceAlt, borderRadius: 12,
      padding: 3, gap: 2, ...style,
    }}>
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} style={{
          padding: '8px 14px', borderRadius: 10, border: 'none',
          background: value === o.value ? tokens.surface : 'transparent',
          color: value === o.value ? tokens.ink : tokens.ink2,
          fontFamily: tokens.sans, fontSize: fs(13), fontWeight: 600, cursor: 'pointer',
          boxShadow: value === o.value ? '0 1px 3px rgba(11,29,58,0.08)' : 'none',
          transition: 'all .15s',
        }}>{o.label}</button>
      ))}
    </div>
  );
}

export function PrimaryButton({ children, onClick, disabled, full, style = {} }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      padding: '14px 20px', borderRadius: 14, border: 'none',
      background: disabled ? tokens.surfaceAlt : tokens.ink,
      color: disabled ? tokens.ink3 : '#fff',
      fontFamily: tokens.sans, fontSize: fs(15), fontWeight: 600,
      cursor: disabled ? 'not-allowed' : 'pointer',
      width: full ? '100%' : 'auto',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
      transition: 'all .15s', ...style,
    }}>{children}</button>
  );
}

export function GhostButton({ children, onClick, style = {} }) {
  return (
    <button onClick={onClick} style={{
      padding: '12px 16px', borderRadius: 12, border: `1px solid ${tokens.line}`,
      background: tokens.surface, color: tokens.ink,
      fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 500, cursor: 'pointer',
      display: 'inline-flex', alignItems: 'center', gap: 8, ...style,
    }}>{children}</button>
  );
}

export function TabBar({ current, onChange }) {
  const { t } = useTranslation();
  const tabs = [
    { id: 'home', icon: Icon.Home, label: t('tabBar.home') },
    { id: 'history', icon: Icon.Clock, label: t('tabBar.history') },
    { id: 'kids', icon: Icon.Kid, label: t('tabBar.kids') },
    { id: 'settings', icon: Icon.Settings, label: t('tabBar.settings') },
  ];
  return (
    <div data-tabbar style={{
      position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 40,
      paddingBottom: `max(${INSET_BOTTOM_MIN}px, calc(env(safe-area-inset-bottom, 0px) + 22px), calc(var(--shot-sab, 0px) + 22px))`, paddingTop: 10,
      background: `linear-gradient(to top, ${tokens.bg} 60%, transparent 100%)`,
      display: 'flex', justifyContent: 'center', gap: 6,
    }}>
      <div style={{
        display: 'flex', gap: 2, background: tokens.surface,
        borderRadius: 999, padding: 5,
        border: `1px solid ${tokens.line}`,
        boxShadow: '0 6px 18px rgba(11,29,58,0.08)',
      }}>
        {tabs.map((t) => {
          const active = t.id === current;
          return (
            <button key={t.id} onClick={() => onChange(t.id)} style={{
              border: 'none', background: active ? tokens.ink : 'transparent',
              color: active ? '#fff' : tokens.ink2,
              padding: '9px 16px', borderRadius: 999, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 7,
              fontFamily: tokens.sans, fontSize: fs(13), fontWeight: 600,
              transition: 'all .15s',
            }}>
              <t.icon s={16} c={active ? '#fff' : tokens.ink2}/>
              {active && t.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
