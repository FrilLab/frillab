import type { Status } from './schema';

/**
 * Draft → (validation) → review → approved → publishing → published → archived.
 * Validation is a gate, not a resting state: a failure stays a draft. Whoever may
 * skip the review approves a draft directly, and passes the same validation.
 */
const transitions = {
  submit: { from: ['draft'], to: 'review' },
  return: { from: ['review', 'approved', 'archived'], to: 'draft' },
  approve: { from: ['draft', 'review'], to: 'approved' },
  publish: { from: ['approved'], to: 'publishing' },
  published: { from: ['publishing'], to: 'published' },
  failed: { from: ['publishing'], to: 'approved' },
  archived: { from: ['publishing'], to: 'archived' },
  /** Any content edit, from any resting state, needs a new review. */
  edit: { from: ['draft', 'review', 'approved', 'published', 'archived'], to: 'draft' },
} as const satisfies Record<string, { from: readonly Status[]; to: Status }>;

export type Transition = keyof typeof transitions;

export function next(status: Status, action: Transition): Status | null {
  const rule = transitions[action];
  return (rule.from as readonly Status[]).includes(status) ? rule.to : null;
}
