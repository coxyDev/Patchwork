/**
 * Oscilloscope display. Reads samples from the module's AnalyserNode and draws them on a canvas every animation
 * frame while audio is on. Drawing is outside React's render cycle (a requestAnimationFrame loop on a canvas),
 * since redrawing 60 times a second through React state would be wasteful.
 */
import { useEffect, useRef } from 'react';
import type { ModuleInstance as PatchModule } from '@patchwork/shared';
import { getEngine, useSynth } from '../store';

const W = 240;
const H = 96;

export function ScopeBody({ module }: { module: PatchModule }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audio = useSynth((s) => s.audio);
  const timebase = module.params.timebase ?? 20;
  // The animation loop is created once, so it reads the timebase through a ref to always see the latest value.
  const timebaseRef = useRef(timebase);
  timebaseRef.current = timebase;
  const id = module.id;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Scale the canvas by the device pixel ratio so the trace is sharp on high-DPI screens.
    const dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const g = canvas.getContext('2d')!;
    g.scale(dpr, dpr);
    const buf = new Float32Array(4096);
    const style = getComputedStyle(canvas);
    // Colours come from CSS variables, so the theme stays in one place (styles.css).
    const trace = style.getPropertyValue('--trace').trim() || '#8aa4ff';
    const grid = style.getPropertyValue('--grid').trim() || 'rgba(255,255,255,0.08)';

    const drawGrid = () => {
      g.clearRect(0, 0, W, H);
      g.strokeStyle = grid;
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 1; i < 4; i++) {
        g.moveTo((W / 4) * i, 0);
        g.lineTo((W / 4) * i, H);
      }
      g.moveTo(0, H / 2);
      g.lineTo(W, H / 2);
      g.stroke();
    };

    drawGrid();
    if (audio !== 'on') return;

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const engine = getEngine();
      const analyser = engine?.getInstance(id)?.analyser;
      if (!engine || !analyser) return;
      analyser.getFloatTimeDomainData(buf);

      // How many samples fill the screen: the timebase (ms) converted to samples, kept within the buffer.
      const want = Math.min(buf.length / 2, Math.max(16, Math.round((timebaseRef.current / 1000) * engine.ctx.sampleRate)));
      // Trigger on a rising zero crossing so periodic waves hold still.
      let start = 0;
      for (let i = 1; i < buf.length - want; i++) {
        if (buf[i - 1]! < 0 && buf[i]! >= 0) {
          start = i;
          break;
        }
      }

      drawGrid();
      g.strokeStyle = trace;
      g.lineWidth = 1.6;
      g.beginPath();
      for (let x = 0; x < W; x++) {
        const v = buf[start + Math.floor((x / W) * want)] ?? 0;
        const y = H / 2 - Math.max(-1, Math.min(1, v)) * (H / 2 - 4);
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [audio, id]);

  return (
    <div className="body scope">
      <canvas ref={canvasRef} style={{ width: W, height: H }} aria-label="Oscilloscope" />
    </div>
  );
}
