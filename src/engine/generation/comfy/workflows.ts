import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ComfyWorkflow } from './workflow.ts';

/**
 * The owner's three ComfyUI workflows ("Jack's Mandalas"), in ComfyUI's API format, taken from their Mac on 2026-12-30.
 * The words in them are only the starting point: DAF puts its own in. The words to stay away from are kept. To change one: change it
 * in ComfyUI, export it again (Workflow → Export (API)) and replace the file here.
 */
export type ComfyWorkflowId = 'scratch' | 'reference' | 'cleanup';

const FILES: Record<ComfyWorkflowId, string> = {
  scratch: '01-mandala-from-scratch.json',
  reference: '02-mandala-from-reference.json',
  cleanup: '03-coloring-page-cleanup.json',
};

export type WorkflowSource = (id: ComfyWorkflowId) => ComfyWorkflow | null;

/** The workflow, or null while its file hasn't been added. */
export const shippedWorkflow: WorkflowSource = (id) => {
  const file = fileURLToPath(new URL(`./workflows/${FILES[id]}`, import.meta.url));
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ComfyWorkflow) : null;
};
