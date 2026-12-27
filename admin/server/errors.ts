import type { Issue } from '../../news/document';

/** An error that is safe to show. Anything else becomes an opaque 500. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: { issues?: Issue[]; detail?: string } = {},
  ) {
    super(code);
  }
}
