import { useEffect, useRef, useState } from 'react';
import type { ParamDef } from '@patchwork/shared';
import { formatValue, fromUnit, toUnit } from '../lib/params';

const SIZE = 46;
const R = 17;
const START = -135;
const SWEEP = 270;

function polar(angleDeg: number, radius: number): [number, number] {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return [SIZE / 2 + radius * Math.cos(a), SIZE / 2 + radius * Math.sin(a)];
}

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

export function Knob({ def, value, onChange }: KnobProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number } | null>(null);
  const [active, setActive] = useState(false);

  const t = toUnit(def, value);
  const angle = START + t * SWEEP;
  const [ix, iy] = polar(angle, R - 4);

  // Latest props for the non-passive wheel listener below.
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
          <line x1={SIZE / 2} y1={SIZE / 2} x2={ix} y2={iy} className="knob__pointer" />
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
