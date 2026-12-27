// Derives paired UI and document colours from one hue, with WCAG contrast limits on the rendered sRGB pairs.
import type { ThemeTint } from '../../shared/model.js';

export function contrast(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const channel = (offset: number) => {
      const x = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
    };
    return .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5);
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

// Use the same minimum for text regardless of format or font size. Test
// against the local surface, including the publisher's own inset panels.
export function readableInk(ink: string, surface: string, preferred: string) {
  if (contrast(ink, surface) >= 4.5) return ink;
  if (contrast(preferred, surface) >= 4.5) return preferred;
  return contrast('#000000', surface) >= 4.5 ? '#000000' : '#ffffff';
}

// Keep hue and perceptual lightness stable at the sRGB gamut boundary. Clipping
// individual channels would shift the hue of the palest papers and blue accents.
export function oklch(lightness: number, chroma: number, hue: number): string {
  const radians = hue * Math.PI / 180;
  for (;;) {
    const a = chroma * Math.cos(radians);
    const b = chroma * Math.sin(radians);
    const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3;
    const m = (lightness - .1055613458 * a - .0638541728 * b) ** 3;
    const s = (lightness - .0894841775 * a - 1.291485548 * b) ** 3;
    const channels = [
      4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
      -.0041960863 * l - .7034186147 * m + 1.707614701 * s,
    ];
    if (channels.every(x => x >= 0 && x <= 1) || chroma < .001) {
      return '#' + channels.map(x => {
        const value = x < .0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - .055;
        return Math.round(255 * Math.min(1, Math.max(0, value))).toString(16).padStart(2, '0');
      }).join('');
    }
    chroma *= .88;
  }
}

export function createPalette({ hue, strength }: ThemeTint, dark: boolean) {
  const tint = strength / 100;
  const tone = (day: number, night: number, chroma: number) => oklch(dark ? night : day, chroma * tint, hue);
  const paper = tone(.99 - .035 * tint, .282, .038);
  const soft = tone(.948, .33, .048);
  const ink = tone(.27, .947, .03);
  const text = tone(.35, .89, .036);

  // Use the same perceptual lightness across syntax roles. Check after gamut
  // mapping, including the slightly more demanding surface of a code block.
  function syntax(angle: number, chroma = .066) {
    const lightness = dark ? .83 : .42;
    const candidate = oklch(lightness, chroma, angle);
    return contrast(candidate, soft) >= 7 ? candidate : oklch(dark ? .86 : .39, chroma, angle);
  }
  return {
    paper, ink, text, soft,
    chrome: tone(.968 - .034 * tint, .263, .047), backdrop: tone(.942 - .04 * tint, .239, .047),
    surface: tone(.994 - .02 * tint, .275, .036), hover: tone(.93, .37, .055),
    border: tone(.89, .347, .048), line: tone(.925, .322, .042), rule: tone(.815, .486, .042),
    muted: tone(.485, .745, .044), accent: tone(.405, .788, .118),
    'accent-ink': tone(.37, .827, .14), 'accent-soft': tone(.935, .355, .083),
    'accent-contrast': tone(.99, .24, .038),
    mark: dark ? '#dca94348' : '#f1ca6b87',
    'syntax-keyword': syntax(311), 'syntax-string': syntax(145), 'syntax-number': syntax(65, .08),
    'syntax-name': syntax(240), 'syntax-comment': tone(.49, .763, .035), 'syntax-variable': syntax(8, .077),
  };
}
export type Palette = ReturnType<typeof createPalette>;
export type ColourRole = keyof Palette;

export function properties(palette: Palette) {
  return Object.entries(palette).map(([role, colour]) => '--' + role + ':' + colour + ';').join('');
}
