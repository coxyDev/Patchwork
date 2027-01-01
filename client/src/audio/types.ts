/**
 * Types shared by the audio module implementations. Each module type in the catalog has a factory
 * (see modules.ts) that builds Web Audio nodes and returns a `ModuleInstance`; the engine only
 * ever talks to modules through this interface.
 */

/** Something a cable can plug into: a node for audio signals, or a param for control voltage. */
export type InputTarget = AudioNode | AudioParam;

/** A live, audible instance of a module in the patch. */
export interface ModuleInstance {
  /** Where cables plug in: an AudioNode (audio) or AudioParam (CV). */
  inputs: Record<string, InputTarget>;
  outputs: Record<string, AudioNode>;
  /** Apply a changed knob value. Implementations should ramp, not jump, to avoid clicks. */
  setParam(id: string, value: number): void;
  /** Called after cables change, with the set of input ports that have a cable. */
  onConnectionsChanged?(connected: ReadonlySet<string>): void;
  /** Stop and disconnect everything this module created. */
  dispose(): void;

  // Optional capabilities used by custom module UIs.
  noteOn?(note: number): void;
  noteOff?(note: number): void;
  allNotesOff?(): void;
  start?(): void;
  stop?(): void;
  isRunning?(): boolean;
  currentStep?(): number;
  /** Present on modules that can be visualised (the scope reads samples from it). */
  analyser?: AnalyserNode;
}

export interface FactoryArgs {
  ctx: AudioContext;
  /** Bus feeding the limiter and speakers; only Output modules touch it. */
  master: AudioNode;
  params: Record<string, number>;
}

export type ModuleFactory = (args: FactoryArgs) => ModuleInstance;
