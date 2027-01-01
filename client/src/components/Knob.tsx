/**
 * Rotary knob and segmented selector. The knob is drawn as SVG: a 270-degree arc from -135 to +135 degrees.
 * Everything works without a mouse too: it is a `slider` for screen readers and takes arrow keys, Home and End.
 * Values are converted between the real parameter value and a 0 to 1 position by lib/params.ts.
 */
import { useEffect, useRef, useState } from 'react';
import type { ParamDef } from '@patchwork/shared';
import { formatValue, fromUnit, toUnit } from '../lib/params';

const SIZE = 46;
const R = 17;
const START = -135;
const SWEEP = 270;

/** Point on a circle of `radius` at `angleDeg` (0 = straight up, clockwise), in the knob's SVG coordinates. */
function polar(angleDeg: number, radius: number): [number, number] {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return [SIZE / 2 + radius * Math.cos(a), SIZE / 2 + radius * Math.sin(a)];
}

/** SVG path for a circular arc between two angles, used for the track and the filled value arc. */
function arc(from: number, to: number): string {
  const [x1, y1] = polar(from, R);
  const [x2, y2] = polar(to, R);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${R} ${R} 0 ${large} 1 ${x2} ${y2}`;
}

interface KnobProps {
  def: ParamDef;
  value: number;
  onChange: (value: number) => void;
}

/**
 * Drag up/down to change (Shift = fine), mouse wheel, arrow keys, double-click to reset to the default.
 * Vertical drag is the convention for audio software: it is precise, and needs no circular motion.
 */
export function Knob({ def, value, onChange }: KnobProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number } | null>(null);
  const [active, setActive] = useState(false);

  const t = toUnit(def, value);
  const angle = START + t * SWEEP;
  // The pointer is a short tick near the rim of the cap, not a line running from its centre.
  const [ix, iy] = polar(angle, R - 6);
  const [ox, oy] = polar(angle, R - 11.5);

  // The wheel listener is attached once, by hand, as non-passive (React's onWheel is passive, so it could not
  // call preventDefault to stop the page scrolling). This ref lets that long-lived listener read the latest props.
  const latest = useRef({ def, t, onChange });
  latest.current = { def, t, onChange };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { def, t, onChange } = latest.current;
      const dir = e.deltaY < 0 ? 1 : -1;
      const next = def.step && def.max - def.min <= 40
        ? t + (dir * def.step) / (def.max - def.min) // step by whole units on small integer ranges
        : t + dir * (e.shiftKey ? 0.005 : 0.025);
      onChange(fromUnit(def, next));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div className="knob" title={`${def.label}: ${formatValue(def, value)}${def.unit && !['Hz', 's', 'ms'].includes(def.unit) ? ' ' + def.unit : ''}\nDrag to change · Shift for fine · Double-click to reset`}>
      <div
        ref={ref}
        className={`knob__dial${active ? ' is-active' : ''}`}
        role="slider"
        tabIndex={0}
        aria-label={def.label}
        aria-valuemin={def.min}
        aria-valuemax={def.max}
        aria-valuenow={value}
        aria-valuetext={formatValue(def, value)}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus();
          drag.current = { y: e.clientY, t };
          setActive(true);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          // Pixels of drag for the full range: 170 normally, 700 with Shift for fine control.
          const sens = e.shiftKey ? 700 : 170;
          onChange(fromUnit(def, drag.current.t + (drag.current.y - e.clientY) / sens));
        }}
        onPointerUp={() => {
          drag.current = null;
          setActive(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setActive(false);
        }}
        onDoubleClick={() => onChange(def.default)}
        onKeyDown={(e) => {
          const big = e.shiftKey ? 5 : 1;
          const stepUnit = def.step ? def.step / (def.max - def.min) : 0.02;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(fromUnit(def, t + stepUnit * big));
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(fromUnit(def, t - stepUnit * big));
          else if (e.key === 'Home') onChange(def.min);
          else if (e.key === 'End') onChange(def.max);
          else return;
          e.preventDefault();
        }}
      >
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
          <path d={arc(START, START + SWEEP)} className="knob__track" />
          {t > 0.002 && <path d={arc(START, angle)} className="knob__value" />}
          <circle cx={SIZE / 2} cy={SIZE / 2} r={R - 5} className="knob__cap" />
          <line x1={ox} y1={oy} x2={ix} y2={iy} className="knob__pointer" />
        </svg>
      </div>
      <div className="knob__readout">{active ? formatValue(def, value) : def.label}</div>
    </div>
  );
}

interface SelectorProps {
  def: ParamDef;
  value: number;
  onChange: (value: number) => void;
}

/** Segmented control for enum params. */
export function Selector({ def, value, onChange }: SelectorProps) {
  return (
    <div className="selector" role="radiogroup" aria-label={def.label}>
      {def.options?.map((label, i) => (
        <button
          key={label}
          type="button"
          role="radio"
          aria-checked={Math.round(value) === i}
          className={Math.round(value) === i ? 'is-on' : ''}
          onClick={() => onChange(i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
