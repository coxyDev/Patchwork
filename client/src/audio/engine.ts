import { MODULE_DEFS, type PatchData } from '@patchwork/shared';
import { createModule } from './modules';
import { safeDisconnect } from './helpers';
import type { InputTarget, ModuleInstance } from './types';

interface ModuleEntry {
  type: keyof typeof MODULE_DEFS;
  instance: ModuleInstance;
  params: Record<string, number>;
}

interface CableEntry {
  signature: string;
  from: AudioNode;
  to: InputTarget;
  toModule: string;
  toPort: string;
}

/**
 * Owns the AudioContext and mirrors a PatchData document into live Web Audio
 * nodes. `sync` is diff-based, so it is cheap to call on every state change.
 */
export class AudioEngine {
  private readonly modules = new Map<string, ModuleEntry>();
  private readonly cables = new Map<string, CableEntry>();
  private readonly master: GainNode;
  private readonly limiter: DynamicsCompressorNode;

  private constructor(readonly ctx: AudioContext) {
    this.master = ctx.createGain();
    // Last line of defence for ears and speakers: a hard-ish limiter.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -4;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.1;
    this.master.connect(this.limiter).connect(ctx.destination);
  }

  static async create(): Promise<AudioEngine> {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    try {
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}worklets/processors.js`);
      if (ctx.state === 'suspended') await ctx.resume();
    } catch (err) {
      void ctx.close();
      throw err;
    }
    return new AudioEngine(ctx);
  }

  get state(): AudioContextState {
    return this.ctx.state;
  }

  getInstance(moduleId: string): ModuleInstance | undefined {
    return this.modules.get(moduleId)?.instance;
  }

  /** Make the live graph match `patch`. */
  sync(patch: PatchData): void {
    const wantedModules = new Map(patch.modules.map((m) => [m.id, m]));
    const wantedCables = new Map(patch.cables.map((c) => [c.id, c]));
    const touched = new Set<string>();

    // 1. Drop cables that are gone, changed, or attached to removed/replaced modules.
    for (const [id, entry] of this.cables) {
      const want = wantedCables.get(id);
      const stale =
        !want ||
        signatureOf(want) !== entry.signature ||
        !wantedModules.has(want.from.module) ||
        !wantedModules.has(want.to.module);
      if (stale) {
        safeDisconnect(entry.from, entry.to);
        touched.add(entry.toModule);
        this.cables.delete(id);
      }
    }

    // 2. Remove modules that are gone (or whose type changed).
    for (const [id, entry] of this.modules) {
      const want = wantedModules.get(id);
      if (!want || want.type !== entry.type) {
        entry.instance.dispose();
        this.modules.delete(id);
        // Any cable that touched it is already disconnected by dispose; forget them.
        for (const [cid, c] of this.cables) {
          const w = wantedCables.get(cid);
          if (w && (w.from.module === id || w.to.module === id)) {
            safeDisconnect(c.from, c.to);
            this.cables.delete(cid);
          }
        }
      }
    }

    // 3. Create new modules, update changed params.
    for (const m of patch.modules) {
      const existing = this.modules.get(m.id);
      if (!existing) {
        try {
          const instance = createModule(m.type, { ctx: this.ctx, master: this.master, params: m.params });
          this.modules.set(m.id, { type: m.type, instance, params: { ...m.params } });
          touched.add(m.id);
        } catch (err) {
          console.error(`[audio] failed to create ${m.type} "${m.id}"`, err);
        }
        continue;
      }
      for (const [name, value] of Object.entries(m.params)) {
        if (existing.params[name] !== value) {
          existing.params[name] = value;
          existing.instance.setParam(name, value);
        }
      }
    }

    // 4. Add new cables.
    for (const c of patch.cables) {
      if (this.cables.has(c.id)) continue;
      const src = this.modules.get(c.from.module)?.instance.outputs[c.from.port];
      const dst = this.modules.get(c.to.module)?.instance.inputs[c.to.port];
      if (!src || !dst) continue;
      try {
        src.connect(dst as AudioNode);
        this.cables.set(c.id, {
          signature: signatureOf(c),
          from: src,
          to: dst,
          toModule: c.to.module,
          toPort: c.to.port,
        });
        touched.add(c.to.module);
      } catch (err) {
        console.error('[audio] could not connect cable', c, err);
      }
    }

    // 5. Tell modules whose inputs changed which ports are now patched.
    for (const id of touched) {
      const entry = this.modules.get(id);
      if (!entry?.instance.onConnectionsChanged) continue;
      const connected = new Set<string>();
      for (const c of this.cables.values()) if (c.toModule === id) connected.add(c.toPort);
      entry.instance.onConnectionsChanged(connected);
    }
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  async suspend(): Promise<void> {
    for (const entry of this.modules.values()) {
      entry.instance.allNotesOff?.();
      entry.instance.stop?.();
    }
    await this.ctx.suspend();
  }

  dispose(): void {
    for (const entry of this.modules.values()) entry.instance.dispose();
    this.modules.clear();
    this.cables.clear();
    void this.ctx.close();
  }
}

function signatureOf(c: PatchData['cables'][number]): string {
  return `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`;
}
