export type InputTarget = AudioNode | AudioParam;

/** A live, audible instance of a module in the patch. */
export interface ModuleInstance {
  /** Where cables plug in: an AudioNode (audio) or AudioParam (CV). */
  inputs: Record<string, InputTarget>;
  outputs: Record<string, AudioNode>;
  setParam(id: string, value: number): void;
  /** Called after cables change, with the set of input ports that have a cable. */
  onConnectionsChanged?(connected: ReadonlySet<string>): void;
  dispose(): void;

  // Optional capabilities used by custom module UIs.
  noteOn?(note: number): void;
  noteOff?(note: number): void;
  allNotesOff?(): void;
  start?(): void;
  stop?(): void;
  isRunning?(): boolean;
  currentStep?(): number;
  analyser?: AnalyserNode;
}

export interface FactoryArgs {
  ctx: AudioContext;
  /** Bus feeding the limiter and speakers; only Output modules touch it. */
  master: AudioNode;
  params: Record<string, number>;
}

export type ModuleFactory = (args: FactoryArgs) => ModuleInstance;
