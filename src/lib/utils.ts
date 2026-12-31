export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTimeMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const m = Math.floor(safe / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const cs = Math.floor((safe % 1000) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('ko-KR');
}

export function uid(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function formatRelativeDate(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return '방금 전';
  if (min < 60) return `${min}분 전`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}일 전`;
  return new Date(iso).toLocaleDateString('ko-KR');
}

export function generateCoverDataUrl(title: string, colorA: string, colorB: string): string {
  const escapeXml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  const initials = escapeXml(
    title
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] ?? '')
      .join('')
      .toUpperCase()
      .slice(0, 3)
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0B0B12"/>
        <stop offset="48%" stop-color="${colorA}55"/>
        <stop offset="100%" stop-color="${colorB}66"/>
      </linearGradient>
      <radialGradient id="glow" cx="72%" cy="32%" r="55%">
        <stop offset="0%" stop-color="${colorB}88"/>
        <stop offset="100%" stop-color="transparent"/>
      </radialGradient>
    </defs>
    <rect width="640" height="360" fill="url(#bg)"/>
    <rect width="640" height="360" fill="url(#glow)"/>
    <g opacity="0.24" stroke="${colorB}" stroke-width="1.5">
      <line x1="0" y1="260" x2="640" y2="260"/>
      <line x1="0" y1="295" x2="640" y2="295"/>
      <line x1="0" y1="330" x2="640" y2="330"/>
      <line x1="120" y1="360" x2="280" y2="180"/>
      <line x1="220" y1="360" x2="310" y2="180"/>
      <line x1="320" y1="360" x2="320" y2="180"/>
      <line x1="420" y1="360" x2="330" y2="180"/>
      <line x1="520" y1="360" x2="360" y2="180"/>
    </g>
    <g fill="${colorA}" opacity="0.85">
      <rect x="64" y="130" width="14" height="90" rx="7"/>
      <rect x="88" y="95" width="14" height="125" rx="7" fill="${colorB}"/>
      <rect x="112" y="148" width="14" height="72" rx="7"/>
      <rect x="136" y="112" width="14" height="108" rx="7" fill="${colorB}"/>
      <rect x="160" y="160" width="14" height="60" rx="7"/>
    </g>
    <text x="580" y="295" font-family="Plus Jakarta Sans, Inter, sans-serif" font-size="96" font-weight="900" fill="white" fill-opacity="0.12" text-anchor="end">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
