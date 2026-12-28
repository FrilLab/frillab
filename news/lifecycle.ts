import type { Status } from './schema';

/**
 * Draft → (validation) → review → approved → published → archived.
 * Validation is a gate, not a resting state: a failure stays a draft. Whoever may
 * skip the review approves a draft directly, and passes the same validation.
 */
const transitions = {
  submit: { from: ['draft'], to: 'review' },
  return: { from: ['review', 'approved', 'archived'], to: 'draft' },
  approve: { from: ['draft', 'review'], to: 'approved' },
  publish: { from: ['approved'], to: 'published' },
  /** Any content edit needs a new review. The public version stays until the next publish. */
  edit: { from: ['draft', 'review', 'approved', 'published', 'archived'], to: 'draft' },
} as const satisfies Record<string, { from: readonly Status[]; to: Status }>;

export type Transition = keyof typeof transitions;

export function next(status: Status, action: Transition): Status | null {
  const rule = transitions[action];
  return (rule.from as readonly Status[]).includes(status) ? rule.to : null;
}
