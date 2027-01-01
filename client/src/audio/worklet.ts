/**
 * Turns an AudioWorklet processor into a patchable module.
 *
 * A worklet node has numbered inputs and outputs, but a cable in this app connects to a named jack, and the engine
 * connects with `src.connect(dst)`, which always means "output 0 to input 0". So each jack gets a tiny gain node
 * that forwards to (or from) the right numbered port of the worklet. The catalog lists the jacks in order, and
 * `inputs`/`outputs` here must match that order.
 *
 * Knobs are forwarded as the worklet's own AudioParams (their names must match the catalog param ids). Knobs that
 * are enums or whole numbers jump immediately; the rest glide briefly, so turning one never clicks.
 */
import { MODULE_DEFS, type ModuleType } from '@patchwork/shared';
import { safeDisconnect } from './helpers';
import type { FactoryArgs, InputTarget, ModuleInstance } from './types';

export interface WorkletSpec {
  type: ModuleType;
  /** Name the processor registered with `registerProcessor`. */
  processor: string;
  /** Input jack ids, in the order of the processor's inputs. */
  inputs?: string[];
  /** Output jack ids, in the order of the processor's outputs. */
  outputs?: string[];
}

export function workletModule(
  { ctx, params }: FactoryArgs,
  spec: WorkletSpec,
  extra: Partial<ModuleInstance> = {},
): ModuleInstance {
  const inIds = spec.inputs ?? [];
  const outIds = spec.outputs ?? ['out'];
  const node = new AudioWorkletNode(ctx, spec.processor, {
    numberOfInputs: inIds.length,
    numberOfOutputs: outIds.length,
    outputChannelCount: outIds.map(() => 1),
    channelCount: 1,
    channelCountMode: 'explicit',
  });

  // Some processors report their position (the Step Seq sends `{ step }` on each advance) for the panel to show.
  let step = -1;
  node.port.onmessage = (e: MessageEvent<{ step?: number }>) => {
    if (typeof e.data?.step === 'number') step = e.data.step;
  };

  const inputs: Record<string, InputTarget> = {};
  const inputNodes = inIds.map((id, i) => {
    const g = ctx.createGain();
    g.connect(node, 0, i);
    inputs[id] = g;
    return g;
  });
  const outputs: Record<string, AudioNode> = {};
  const outputNodes = outIds.map((id, i) => {
    const g = ctx.createGain();
    node.connect(g, i, 0);
    outputs[id] = g;
    return g;
  });

  const defs = new Map(MODULE_DEFS[spec.type].params.map((d) => [d.id, d]));
  const apply = (id: string, value: number, immediate: boolean) => {
    const param = node.parameters.get(id);
    if (!param) return;
    const def = defs.get(id);
    const jump = immediate || !!def?.options || (def?.step !== undefined && def.step >= 1);
    if (jump) param.setValueAtTime(value, ctx.currentTime);
    else param.setTargetAtTime(value, ctx.currentTime, 0.015);
  };
  for (const [id, value] of Object.entries(params)) apply(id, value, true);

  return {
    inputs,
    outputs,
    setParam(id, value) {
      apply(id, value, false);
    },
    // Some processors behave differently when a jack is unpatched (a sample-and-hold samples its own noise, a
    // low-pass gate stays open), so tell them which inputs have a cable.
    onConnectionsChanged(connected) {
      node.port.postMessage({ connected: [...connected] });
    },
    dispose() {
      [node, ...inputNodes, ...outputNodes].forEach((n) => safeDisconnect(n));
    },
    currentStep: () => step,
    ...extra,
  };
}
