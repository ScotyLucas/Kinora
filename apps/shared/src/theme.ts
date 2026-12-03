// Server theme (theme plugins, milestone 8) and server branding accent.
// The server serves the active theme's token overrides as CSS; the app links it once per server.
import type { Api } from './api';
import { state } from './app';

let applied = '';

export function applyServerTheme(a: Api): void {
  const key = a.base + '|' + (state.me && state.me.profile ? state.me.profile.id : 0);
  if (key === applied) return;
  applied = key;
  const old = document.getElementById('server-theme');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  if (!state.me || !state.me.profile) return;
  const mode = document.documentElement.className.indexOf('mode-tv') >= 0 ? 'tv' : 'mobile';
  const link = document.createElement('link');
  link.id = 'server-theme';
  link.rel = 'stylesheet';
  link.href = `${a.base}/api/themes/active.css?mode=${mode}&profile=${state.me.profile.id}${a.mediaToken ? '&st=' + encodeURIComponent(a.mediaToken) : ''}`;
  link.onerror = () => { if (link.parentNode) link.parentNode.removeChild(link); }; // older server: no themes
  document.head.appendChild(link);
  applyAccent(state.branding && state.branding.accent);
}

/** The server accent plus the ink on it (dark on light accents, near-white on dark ones) and its dimmed variant. */
export function applyAccent(accent: string | undefined | null): void {
  const st = document.documentElement.style;
  if (!accent || !/^#[0-9a-fA-F]{6}$/.test(accent)) { st.removeProperty('--amber'); st.removeProperty('--amber-ink'); st.removeProperty('--amber-dim'); return; }
  const n = parseInt(accent.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = 0.2126 * lin(ch[0]) + 0.7152 * lin(ch[1]) + 0.0722 * lin(ch[2]);
  st.setProperty('--amber', accent);
  st.setProperty('--amber-ink', lum > 0.18 ? '#2b1c00' : '#fff8ee');
  st.setProperty('--amber-dim', '#' + ch.map(c => ('0' + Math.round(c * 0.69).toString(16)).slice(-2)).join(''));
}
