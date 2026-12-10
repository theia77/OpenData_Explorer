import type { DragEvent } from 'react';
import type { FieldRef } from '../../report/types';

/** What is being dragged: a field from the Data pane, or a chip from a well (`from`), which moves. */
export interface FieldDrag {
  field: FieldRef;
  label: string;
  from?: { visual: string; role: string; index: number };
}

export const FIELD_MIME = 'application/x-odx-field';

/**
 * The drag in progress. Browsers hide dataTransfer data until the drop, so drop targets that must decide during
 * dragover (and tests) read it here.
 */
let current: FieldDrag | undefined;

export function startFieldDrag(e: DragEvent, drag: FieldDrag): void {
  current = drag;
  e.dataTransfer.effectAllowed = drag.from ? 'move' : 'copy';
  e.dataTransfer.setData(FIELD_MIME, JSON.stringify(drag));
  e.dataTransfer.setData('text/plain', drag.label);
  document.documentElement.classList.add('odx-dragging-field');
}

export function endFieldDrag(): void {
  current = undefined;
  document.documentElement.classList.remove('odx-dragging-field');
}

/** The field being dragged over a target, if the drag is one of ours. */
export function draggedField(e: DragEvent): FieldDrag | undefined {
  if (current) return current;
  const types = Array.from(e.dataTransfer?.types ?? []);
  if (!types.includes(FIELD_MIME)) return undefined;
  try {
    return JSON.parse(e.dataTransfer.getData(FIELD_MIME)) as FieldDrag;
  } catch {
    return undefined;
  }
}
