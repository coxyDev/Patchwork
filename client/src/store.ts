/**
 * The editor's state (Zustand). The `patch` document here is the single source of truth: the UI
 * renders from it, and the audio engine is kept in step with it by the subscription at the bottom
 * of this file. Never poke the engine directly to change the sound; change the patch instead.
 */
import { create } from 'zustand';
import {
  FACTORY_PRESETS,
  MODULE_DEFS,
  defaultParams,
  emptyPatch,
  normalizePatch,
  wouldCreateCycle,
  type ModuleType,
  type PatchData,
  type PatchRecord,
  type PortRef,
} from '@patchwork/shared';
import { AudioEngine } from './audio/engine';

// Short random ids for new modules and cables. Collisions are astronomically unlikely within one
// patch (at most 128 modules + 512 cables), and the server rejects duplicates anyway.
const uid = () => Math.random().toString(36).slice(2, 8);

export type AudioStatus = 'off' | 'starting' | 'on' | 'error';

export interface Notice {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

export type ConnectResult = { ok: true } | { ok: false; reason: string };

interface SynthState {
  /** The patch being edited: modules and cables. */
  patch: PatchData;
  /** Database id of the open patch; null while it has never been saved. */
  patchId: string | null;
  patchName: string;
  /** The open patch is a read-only factory preset: saving makes a copy. */
  isFactory: boolean;
  /** Edited since the last load/save. Drives the "unsaved changes" prompts. */
  dirty: boolean;

  audio: AudioStatus;
  audioError: string | null;
  /** Which sequencer modules are currently playing, by module id. */
  running: Record<string, boolean>;

  selectedCable: string | null;
  /** Latest toast message. */
  notice: Notice | null;

  addModule(type: ModuleType, x: number, y: number): string;
  removeModule(id: string): void;
  moveModule(id: string, x: number, y: number): void;
  setParam(id: string, name: string, value: number): void;

  connect(a: PortRef, b: PortRef): ConnectResult;
  removeCable(id: string): void;
  removeCablesAtPort(moduleId: string, port: string): void;
  selectCable(id: string | null): void;

  loadPatch(record: Pick<PatchRecord, 'id' | 'name' | 'data' | 'isFactory'>): void;
  newPatch(): void;
  setName(name: string): void;
  markSaved(record: Pick<PatchRecord, 'id' | 'name' | 'isFactory'>): void;
  /** Signed out: the open patch no longer belongs to anyone, so it becomes unsaved work. */
  detachFromAccount(): void;

  powerOn(): Promise<void>;
  powerOff(): Promise<void>;
  toggleSequencer(id: string): Promise<void>;

  notify(text: string, kind?: Notice['kind']): void;
}

// The audio engine holds live Web Audio nodes, which are not serialisable state, so it lives outside
// the store. It is created lazily on the first power-on (browsers require a user gesture to start audio).
let engine: AudioEngine | null = null;
let noticeCounter = 0;

/** The audio engine, once audio has been started (null before). Used by module bodies like the scope. */
export const getEngine = () => engine;

// New visitors start with the first preset loaded so there is something to hear straight away.
const initial = FACTORY_PRESETS[0]!;

export const useSynth = create<SynthState>((set, get) => ({
  patch: structuredClone(initial.data),
  patchId: null,
  patchName: 'Untitled patch',
  isFactory: false,
  dirty: false,

  audio: 'off',
  audioError: null,
  running: {},

  selectedCable: null,
  notice: null,

  addModule(type, x, y) {
    const id = `${type}-${uid()}`;
    set((s) => ({
      patch: {
        ...s.patch,
        modules: [...s.patch.modules, { id, type, x: Math.round(x), y: Math.round(y), params: defaultParams(type) }],
      },
      dirty: true,
    }));
    return id;
  },

  removeModule(id) {
    set((s) => {
      const running = { ...s.running };
      delete running[id];
      return {
        patch: {
          ...s.patch,
          modules: s.patch.modules.filter((m) => m.id !== id),
          cables: s.patch.cables.filter((c) => c.from.module !== id && c.to.module !== id),
        },
        running,
        selectedCable: null,
        dirty: true,
      };
    });
  },

  moveModule(id, x, y) {
    set((s) => ({
      patch: {
        ...s.patch,
        modules: s.patch.modules.map((m) =>
          m.id === id ? { ...m, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) } : m,
        ),
      },
      dirty: true,
    }));
  },

  setParam(id, name, value) {
    set((s) => ({
      patch: {
        ...s.patch,
        modules: s.patch.modules.map((m) => (m.id === id ? { ...m, params: { ...m.params, [name]: value } } : m)),
      },
      dirty: true,
    }));
  },

  connect(a, b) {
    const { patch } = get();
    const modA = patch.modules.find((m) => m.id === a.module);
    const modB = patch.modules.find((m) => m.id === b.module);
    if (!modA || !modB) return { ok: false, reason: 'Module not found' };

    // Rules for a valid cable are enforced here, not only in the UI, so every way of connecting
    // (drag, tests, future keyboard shortcuts) behaves the same.
    // Accept the drag in either direction: normalise to output -> input.
    const aIsOut = MODULE_DEFS[modA.type].outputs.some((p) => p.id === a.port);
    const bIsOut = MODULE_DEFS[modB.type].outputs.some((p) => p.id === b.port);
    if (aIsOut === bIsOut) {
      return { ok: false, reason: aIsOut ? 'Connect an output to an input, not two outputs' : 'Connect an output to an input, not two inputs' };
    }
    const from = aIsOut ? a : b;
    const to = aIsOut ? b : a;

    if (patch.cables.some((c) => c.from.module === from.module && c.from.port === from.port && c.to.module === to.module && c.to.port === to.port)) {
      return { ok: false, reason: 'Those jacks are already connected' };
    }
    if (wouldCreateCycle(patch, from.module, to.module)) {
      return { ok: false, reason: 'That would create a feedback loop. Route it through a Delay module.' };
    }

    set((s) => ({
      patch: {
        ...s.patch,
        cables: [...s.patch.cables, { id: `c-${uid()}`, from: { ...from }, to: { ...to } }],
      },
      dirty: true,
    }));
    return { ok: true };
  },

  removeCable(id) {
    set((s) => ({
      patch: { ...s.patch, cables: s.patch.cables.filter((c) => c.id !== id) },
      selectedCable: s.selectedCable === id ? null : s.selectedCable,
      dirty: true,
    }));
  },

  removeCablesAtPort(moduleId, port) {
    set((s) => ({
      patch: {
        ...s.patch,
        cables: s.patch.cables.filter(
          (c) => !((c.from.module === moduleId && c.from.port === port) || (c.to.module === moduleId && c.to.port === port)),
        ),
      },
      dirty: true,
    }));
  },

  selectCable(id) {
    set({ selectedCable: id });
  },

  loadPatch(record) {
    set({
      // normalizePatch fills in knobs added since the patch was saved. Clone so edits never mutate the loaded record.
      patch: normalizePatch(structuredClone(record.data)),
      patchId: record.id,
      patchName: record.name,
      isFactory: record.isFactory,
      dirty: false,
      running: {},
      selectedCable: null,
    });
  },

  newPatch() {
    set({
      patch: emptyPatch(),
      patchId: null,
      patchName: 'Untitled patch',
      isFactory: false,
      dirty: false,
      running: {},
      selectedCable: null,
    });
  },

  setName(name) {
    set({ patchName: name, dirty: true });
  },

  markSaved(record) {
    set({ patchId: record.id, patchName: record.name, isFactory: record.isFactory, dirty: false });
  },

  detachFromAccount() {
    set((s) =>
      s.patchId && !s.isFactory ? { patchId: null, dirty: s.patch.modules.length > 0 } : s,
    );
  },

  /** Start audio. Safe to call repeatedly. On failure the error is kept in `audioError` for the top bar. */
  async powerOn() {
    if (get().audio === 'starting' || get().audio === 'on') return;
    set({ audio: 'starting', audioError: null });
    try {
      // Creating and resuming the AudioContext must happen inside a click handler's call stack, or the browser blocks it.
      if (!engine) engine = await AudioEngine.create();
      else await engine.resume();
      engine.sync(get().patch);
      set({ audio: 'on' });
    } catch (err) {
      console.error(err);
      engine = null;
      set({ audio: 'error', audioError: err instanceof Error ? err.message : String(err) });
    }
  },

  async powerOff() {
    if (engine) await engine.suspend();
    set({ audio: 'off', running: {} });
  },

  // The sequencer owns its own clock inside the engine; this just starts or stops it (and powers on first).
  async toggleSequencer(id) {
    if (get().audio !== 'on') await get().powerOn();
    const instance = engine?.getInstance(id);
    if (!instance?.start || !instance.stop) return;
    if (instance.isRunning?.()) instance.stop();
    else instance.start();
    set((s) => ({ running: { ...s.running, [id]: instance.isRunning?.() ?? false } }));
  },

  notify(text, kind = 'info') {
    set({ notice: { id: ++noticeCounter, text, kind } });
  },
}));

// Keep the audio graph in step with the patch document. Zustand creates a new `patch` object on every
// change, so the cheap reference comparison is enough to detect an edit.
useSynth.subscribe((state, prev) => {
  if (engine && state.audio === 'on' && state.patch !== prev.patch) engine.sync(state.patch);
});
