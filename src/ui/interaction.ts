import type { InteractionState } from '../query/visualQuery';
import type { FieldRef, Literal } from '../report/types';

/** What a visual asks of the page's interaction state. */
export type InteractionAction =
  /** A slicer's new selection; an empty array means "All". */
  | { type: 'slicer'; visual: string; values: Literal[] }
  /** A data point clicked in a chart (cross-highlight); `values` empty clears it. */
  | { type: 'highlight'; source: string; field: FieldRef; values: Literal[] }
  | { type: 'clearHighlight' };

export function emptyInteractionState(): InteractionState {
  return { slicers: new Map(), filterOverrides: new Map() };
}

/** Pass-through until the interaction rules are implemented: the state is returned unchanged. */
export function reduceInteraction(state: InteractionState, _action: InteractionAction): InteractionState {
  return state;
}
