// Previews the two reading palettes locally while the user drags, committing one tint on release.
import { useState } from 'react';
import type { PointerEvent } from 'react';
import { Check, Moon, RotateCcw, Sun } from 'lucide-react';
import { defaultTint } from '../../shared/model.js';
import type { ThemeTint } from '../../shared/model.js';
import { createPalette, oklch } from './palette.js';

const swatches = [
  ['Linen', 80, 40], ['Terracotta', 33, 56], ['Rose', 355, 46], ['Iris', 302, 57],
  ['Ocean', 247, 58], ['Lagoon', 192, 55], ['Sage', 145, 35], ['Graphite', 145, 0],
] as const;

function position(tint: ThemeTint) {
  const angle = tint.hue * Math.PI / 180;
  return { left: (50 + Math.sin(angle) * tint.strength / 2) + '%', top: (50 - Math.cos(angle) * tint.strength / 2) + '%' };
}

export default function ThemePicker({ tint, onChange }: { tint: ThemeTint; onChange(value: ThemeTint): void }) {
  const [draft, setDraft] = useState<ThemeTint>();
  const selected = draft ?? tint;
  const radius = selected.strength;
  const angle = selected.hue;

  function pick(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = 2 * (event.clientX - bounds.left) / bounds.width - 1;
    const y = 2 * (event.clientY - bounds.top) / bounds.height - 1;
    const strength = Math.min(100, Math.round(Math.hypot(x, y) * 100));
    return { hue: strength ? (Math.round(Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360 : angle, strength };
  }

  return <section className="theme-picker" aria-label="Colour theme">
    <div className="tint-disc" title="Drag to pick a tint. Move toward the centre for softer colours."
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDraft(pick(event));
      }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setDraft(pick(event)); }}
      onPointerUp={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        onChange(pick(event));
        setDraft(undefined);
      }}
      onLostPointerCapture={() => setDraft(undefined)}>
      <input className="sr-only" type="range" aria-label="Theme hue" max="359" value={angle} aria-valuetext={angle + '°'}
        onChange={event => onChange({ ...selected, hue: event.target.valueAsNumber })} />
      <input className="sr-only" type="range" aria-label="Tint strength" value={radius} aria-valuetext={radius + '%'}
        onChange={event => onChange({ ...selected, strength: event.target.valueAsNumber })} />
      <span className="tint-pin" style={{ ...position(selected), background: oklch(.72, radius * .0016, angle) }} />
    </div>
    <div className="theme-choices">
      <div className="theme-pair">
        {[false, true].map(dark => {
          const colours = createPalette(selected, dark);
          const Icon = dark ? Moon : Sun;
          return <div key={String(dark)} className="theme-preview" style={{ background: colours.paper, color: colours.ink }}>
            <div><Icon size={13} strokeWidth={1.75} />{dark ? 'Dark' : 'Light'}</div>
            <strong style={{ color: colours['accent-ink'] }}>Aa</strong>
            <div className="preview-lines" aria-hidden="true" style={{ color: colours.text }}><i /><i /><i /></div>
          </div>;
        })}
      </div>
      <div className="theme-swatches">
        {swatches.map(([name, hue, strength]) => <button key={name} type="button" aria-label={name + ' tint'} title={name}
          style={{ background: oklch(.72, strength * .0022, hue) }} aria-pressed={angle === hue && radius === strength}
          onClick={() => onChange({ hue, strength })}>{angle === hue && radius === strength && <Check size={13} strokeWidth={2.7} />}</button>)}
      </div>
    </div>
    <div className="theme-reset"><span>Drag to tint both themes</span>
      <button type="button" className="text-button" onClick={() => onChange(defaultTint)}><RotateCcw size={12} /> Reset colours</button>
    </div>
  </section>;
}
