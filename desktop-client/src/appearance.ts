// Appearance of the media and its caption, applied the same way to the overlay window and to OBS.
export type OverlayAppearance = {
  /** Opacity of the media, in percent. */
  mediaOpacity: number;
  /** Opacity of the caption text, in percent. */
  textOpacity: number;
  /** Caption size, in percent of the page's own size. */
  textSize: number;
  textColor: string;
  /** Caption outline thickness, in pixels; 0 keeps the page's own soft shadow. */
  textOutlineWidth: number;
  textOutlineColor: string;
};

// Defaults reproduce the page's own look, so an update changes nothing until the user moves a setting.
export const DEFAULT_APPEARANCE: OverlayAppearance = {
  mediaOpacity: 100,
  textOpacity: 100,
  textSize: 100,
  textColor: '#ffffff',
  textOutlineWidth: 0,
  textOutlineColor: '#000000',
};

export const APPEARANCE_LIMITS = {
  opacity: { min: 10, max: 100 },
  textSize: { min: 50, max: 200 },
  textOutlineWidth: { min: 0, max: 8 },
} as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function clampInt(value: unknown, limits: { min: number; max: number }, fallback: number): number {
  const n = Number(value);
  if (value === null || value === '' || !Number.isFinite(n)) return fallback;
  return Math.max(limits.min, Math.min(limits.max, Math.round(n)));
}

function normalizeColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX_COLOR.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

export function normalizeAppearance(candidate: unknown): OverlayAppearance {
  const raw = (typeof candidate === 'object' && candidate !== null ? candidate : {}) as Record<string, unknown>;
  const d = DEFAULT_APPEARANCE;
  return {
    mediaOpacity: clampInt(raw.mediaOpacity, APPEARANCE_LIMITS.opacity, d.mediaOpacity),
    textOpacity: clampInt(raw.textOpacity, APPEARANCE_LIMITS.opacity, d.textOpacity),
    textSize: clampInt(raw.textSize, APPEARANCE_LIMITS.textSize, d.textSize),
    textColor: normalizeColor(raw.textColor, d.textColor),
    textOutlineWidth: clampInt(raw.textOutlineWidth, APPEARANCE_LIMITS.textOutlineWidth, d.textOutlineWidth),
    textOutlineColor: normalizeColor(raw.textOutlineColor, d.textOutlineColor),
  };
}

// The page's own caption size, which textSize scales.
const PAGE_TEXT_SIZE = 'calc(2.6rem * var(--scale))';
const PAGE_TEXT_SHADOW = '0 2px 18px rgba(0, 0, 0, 0.5)';
const OUTLINE_STEPS = 16;

function percent(value: number): string {
  return String(value / 100);
}

// A ring of hard shadows draws an outline outside the glyphs, unlike -webkit-text-stroke,
// which eats into them, and it also renders in the older Chromium of OBS browser sources.
function outlineShadows(width: number, color: string): string {
  const shadows: string[] = [];
  for (let step = 0; step < OUTLINE_STEPS; step++) {
    const angle = (2 * Math.PI * step) / OUTLINE_STEPS;
    const x = Math.round(Math.cos(angle) * width * 100) / 100;
    const y = Math.round(Math.sin(angle) * width * 100) / 100;
    shadows.push(`${x}px ${y}px 0 ${color}`);
  }
  return shadows.join(', ');
}

// Only settings moved off their default produce a rule, so the page keeps its own look otherwise.
// Every value comes from normalizeAppearance: numbers and #rrggbb colors only.
export function buildAppearanceCss(input: OverlayAppearance): string {
  const a = normalizeAppearance(input);
  const d = DEFAULT_APPEARANCE;
  const rules: string[] = [];

  if (a.mediaOpacity !== d.mediaOpacity) {
    rules.push(`#message-block { opacity: ${percent(a.mediaOpacity)} !important; }`);
  }

  const text: string[] = [];
  if (a.textOpacity !== d.textOpacity) text.push(`opacity: ${percent(a.textOpacity)} !important;`);
  if (a.textSize !== d.textSize) text.push(`font-size: calc(${PAGE_TEXT_SIZE} * ${percent(a.textSize)}) !important;`);
  if (a.textColor !== d.textColor) text.push(`color: ${a.textColor} !important;`);
  if (a.textOutlineWidth > 0) {
    text.push(
      `text-shadow: ${outlineShadows(a.textOutlineWidth, a.textOutlineColor)}, ${PAGE_TEXT_SHADOW} !important;`,
    );
  }
  if (text.length > 0) rules.push(`#message-text { ${text.join(' ')} }`);

  return rules.join('\n');
}
