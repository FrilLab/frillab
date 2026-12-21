import type { PipelineConfig, RawAdvisoryInput, SourceCursor } from '../types.ts';

export type CollectorContext = {
  config: PipelineConfig;
  cursor: SourceCursor | null;
  fetchImpl?: typeof fetch;
};

export type CollectorOutput = {
  sourceId: string;
  advisories: RawAdvisoryInput[];
  nextCursor: string | null;
  latestModifiedAt: string | null;
  kevEntries?: Array<{ cveId: string; dueDate: string | null; url: string }>;
};
