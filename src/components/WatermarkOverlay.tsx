import { useMemo } from 'react';

interface WatermarkOverlayProps {
  label?: string | null;
  visible: boolean;
}

/**
 * Non-blocking diagonal SVG watermark deterrent for sensitive internal/admin views
 * (Members, Zions, Settings, Scoreboard). Uses pointer-events: none so UI clicks are never affected.
 */
export function WatermarkOverlay({ label, visible }: WatermarkOverlayProps) {
  const safeText = useMemo(() => {
    const clean = (label || '').trim().slice(0, 64);
    if (!clean) return '';
    return clean.replace(/[<>&"']/g, '');
  }, [label]);

  const bgUrl = useMemo(() => {
    if (!safeText) return '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><text x="160" y="100" fill="#64748b" fill-opacity="0.065" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="600" text-anchor="middle" dominant-baseline="middle" transform="rotate(-24 160 100)">${safeText}</text></svg>`;
    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }, [safeText]);

  if (!visible || !bgUrl) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[45] pointer-events-none select-none print:block"
      style={{
        backgroundImage: bgUrl,
        backgroundRepeat: 'repeat',
      }}
    />
  );
}
