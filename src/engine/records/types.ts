/**
 * What record.json holds (the owner's spec, 2026-12-28). Machine steps and human steps are separate lists, and only
 * something a person does on screen adds a human step. A box nobody knows the answer to stays empty.
 */
export interface MachineStep {
  when: string;
  model: string;
  model_version: string;
  prompt: string;
  settings: string;
  seed: string;
  input_file: string;
  output_file: string;
  /** The app has no score for a single picture, so this stays null. */
  score: number | null;
  /** The git commit of the app that made it. */
  daf_version: string;
  /** Which version of the product it was made for. */
  version?: number;
  /** True when it was read back from the app's logs later instead of being written when it happened. */
  filled_in_later?: true;
}

export const HUMAN_ACTIONS = ['drew', 'redrew', 'added', 'removed', 'arranged'] as const;
export type HumanAction = (typeof HUMAN_ACTIONS)[number];

export interface HumanStep {
  when: string;
  who: string;
  action: HumanAction;
  before_file: string;
  after_file: string;
  what_changed: string;
}

/** Everything else that happened, oldest first: decisions, publishing, files put in, corrections. Only ever added to. */
export interface LogEntry {
  when: string;
  what: 'imported' | 'drawn_on_screen' | 'edited_on_screen' | 'not_used' | 'decision' | 'final' | 'published' | 'registration' | 'first_published' | 'ai_label' | 'file_added' | 'correction';
  /** 'app' when the app did it by itself, 'you' for something pressed on screen. */
  by: 'app' | 'you';
  version?: number;
  file?: string;
  note?: string;
  kept?: boolean;
  place?: string;
  url?: string;
  ai_label?: string;
  /** Corrections: which human step (1 is the first) this puts right. */
  step?: number;
  source_tool?: string;
  original_name?: string;
  prompt?: string;
  before_file?: string;
  filled_in_later?: true;
}

export interface UsedIn {
  product_id: string;
  version_id: string;
  product: string;
  version: number;
  /** The picture's file name inside the product. */
  picture: string;
  file: string;
}

export interface ImageRecord {
  id: string;
  theme: string;
  machine_steps: MachineStep[];
  human_steps: HumanStep[];
  decision: { kept: boolean | null; why: string };
  publication: { first_published: string; where: string; ai_label: string; registration: string };
  file_hashes: Record<string, string>;
  /** Which file is the finished picture; empty until one is approved. */
  final_file: string;
  product: { id: string; title: string; type: string } | null;
  slot: string;
  used_in: UsedIn[];
  log: LogEntry[];
  /** What this record is about; the app finds it again by this. */
  key: string;
  created: string;
}
