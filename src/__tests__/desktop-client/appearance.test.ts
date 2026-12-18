import { describe, it, expect } from 'vitest';
import { DEFAULT_APPEARANCE, buildAppearanceCss, normalizeAppearance } from '../../../desktop-client/src/appearance';
import { normalizeSettings } from '../../../desktop-client/src/utils';

describe('normalizeAppearance', () => {
  it('returns the defaults for a missing or non-object value', () => {
    expect(normalizeAppearance(undefined)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance('loud')).toEqual(DEFAULT_APPEARANCE);
  });

  it('keeps valid values', () => {
    const value = {
      mediaOpacity: 60,
      textOpacity: 80,
      textSize: 150,
      textColor: '#ff8800',
      textOutlineWidth: 3,
      textOutlineColor: '#112233',
    };
    expect(normalizeAppearance(value)).toEqual(value);
  });

  it('clamps numbers to their limits and rounds them', () => {
    const result = normalizeAppearance({
      mediaOpacity: 0,
      textOpacity: 250,
      textSize: 10,
      textOutlineWidth: 2.6,
    });
    expect(result.mediaOpacity).toBe(10);
    expect(result.textOpacity).toBe(100);
    expect(result.textSize).toBe(50);
    expect(result.textOutlineWidth).toBe(3);
  });

  it('falls back to the default for non-numeric values', () => {
    const result = normalizeAppearance({ mediaOpacity: 'abc', textSize: null, textOpacity: '' });
    expect(result.mediaOpacity).toBe(DEFAULT_APPEARANCE.mediaOpacity);
    expect(result.textSize).toBe(DEFAULT_APPEARANCE.textSize);
    expect(result.textOpacity).toBe(DEFAULT_APPEARANCE.textOpacity);
  });

  it('accepts numeric strings from form inputs', () => {
    expect(normalizeAppearance({ mediaOpacity: '45' }).mediaOpacity).toBe(45);
  });

  it('lowercases valid colors and rejects anything that is not #rrggbb', () => {
    expect(normalizeAppearance({ textColor: '#ABCDEF' }).textColor).toBe('#abcdef');
    for (const bad of ['red', '#fff', '#12345g', '#000000;} body{display:none', 42]) {
      expect(normalizeAppearance({ textColor: bad, textOutlineColor: bad })).toMatchObject({
        textColor: DEFAULT_APPEARANCE.textColor,
        textOutlineColor: DEFAULT_APPEARANCE.textOutlineColor,
      });
    }
  });
});

describe('normalizeSettings appearance', () => {
  it('defaults the appearance for settings saved by an older version', () => {
    expect(normalizeSettings({}).appearance).toEqual(DEFAULT_APPEARANCE);
  });

  it('normalizes a stored appearance', () => {
    const settings = normalizeSettings({ appearance: { ...DEFAULT_APPEARANCE, textSize: 999 } });
    expect(settings.appearance.textSize).toBe(200);
  });
});

describe('buildAppearanceCss', () => {
  it('returns no CSS for the defaults, so the page keeps its own look', () => {
    expect(buildAppearanceCss(DEFAULT_APPEARANCE)).toBe('');
  });

  it('sets the media opacity on the media block only', () => {
    const css = buildAppearanceCss({ ...DEFAULT_APPEARANCE, mediaOpacity: 40 });
    expect(css).toBe('#message-block { opacity: 0.4 !important; }');
  });

  it('styles the caption from its settings', () => {
    const css = buildAppearanceCss({ ...DEFAULT_APPEARANCE, textOpacity: 75, textSize: 150, textColor: '#ffcc00' });
    expect(css).toContain('#message-text {');
    expect(css).toContain('opacity: 0.75 !important;');
    expect(css).toContain('font-size: calc(calc(2.6rem * var(--scale)) * 1.5) !important;');
    expect(css).toContain('color: #ffcc00 !important;');
    expect(css).not.toContain('#message-block');
  });

  it('draws the outline as a ring of hard shadows and keeps the soft shadow', () => {
    const css = buildAppearanceCss({ ...DEFAULT_APPEARANCE, textOutlineWidth: 2, textOutlineColor: '#123456' });
    expect(css).toContain('2px 0px 0 #123456');
    expect(css).toContain('-2px 0px 0 #123456');
    expect(css).toContain('0 2px 18px rgba(0, 0, 0, 0.5) !important;');
    expect(css.match(/#123456/g)).toHaveLength(16);
  });

  it('ignores an outline color while the outline is off', () => {
    expect(buildAppearanceCss({ ...DEFAULT_APPEARANCE, textOutlineColor: '#ff0000' })).toBe('');
  });

  it('never lets a value break out of its declaration', () => {
    const css = buildAppearanceCss({
      ...DEFAULT_APPEARANCE,
      textColor: 'red; } body { display: none',
      mediaOpacity: '1; } body { display: none' as unknown as number,
    });
    expect(css).not.toContain('body');
  });
});
