export type TrustTier =
  | 'vendor'
  | 'aggregator_verified'
  | 'aggregator'
  | 'enrichment';

export type TechCategory =
  | 'nodejs_npm'
  | 'react_nextjs_js_ts'
  | 'java_spring'
  | 'docker_cloud'
  | 'github_supply_chain'
  | 'postgres_redis_devtools';

export type SeverityLevel =
  | 'CRITICAL'
  | 'HIGH'
  | 'MEDIUM'
  | 'LOW'
  | 'UNKNOWN';

export type AdvisoryStatus = 'active' | 'updated' | 'withdrawn' | 'merged';

export type EpisodeState =
  | 'collected'
  | 'selected'
  | 'drafted'
  | 'verified'
  | 'approved'
  | 'rendered'
  | 'ready_for_upload'
  | 'published'
  | 'rejected'
  | 'needs_revision'
  | 'needs_review'
  | 'deferred_budget'
  | 'correction_required'
  | 'failed';

export type AffectedPackage = {
  ecosystem: string;
  name: string;
  vulnerableRange?: string;
  patchedVersion?: string;
};

export type RawAdvisoryInput = {
  sourceId: string;
  externalId: string;
  trustTier: TrustTier;
  title: string;
  summary: string;
  url: string;
  severity: SeverityLevel;
  cvssScore?: number | null;
  status: AdvisoryStatus;
  affectedPackages: AffectedPackage[];
  affectedVersions: string[];
  fixedVersions: string[];
  references: string[];
  aliases: string[];
  publishedAt: string | null;
  modifiedAt: string | null;
  collectedAt: string;
  rawPayload: unknown;
};

export type CanonicalAdvisory = {
  canonicalId: string;
  primarySourceId: string;
  title: string;
  summary: string;
  primaryUrl: string;
  severity: SeverityLevel;
  cvssScore: number | null;
  isKev: boolean;
  kevDueDate: string | null;
  status: AdvisoryStatus;
  categories: TechCategory[];
  affectedProducts: string[];
  affectedVersions: string[];
  fixedVersions: string[];
  sourceUrls: Array<{ label: string; url: string; trustTier: TrustTier }>;
  aliases: string[];
  conflictFlag: boolean;
  conflictNotes: string[];
  sourceCount: number;
  revision: number;
  contentHash: string;
  publishedAt: string | null;
  modifiedAt: string | null;
  firstCollectedAt: string;
  lastCollectedAt: string;
};

export type SourceCursor = {
  sourceId: string;
  cursorValue: string | null;
  lastModifiedAt: string | null;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastStatus: string;
  lastError: string | null;
  itemsCollectedTotal: number;
};

export type EditorialClaim = {
  claim: string;
  evidenceQuote: string;
  sourceUrl: string;
  verificationStatus: 'confirmed' | 'uncertain' | 'disputed';
};

export type ScriptSegmentRole =
  | 'hook'
  | 'what_happened'
  | 'why_it_matters'
  | 'remediation'
  | 'checklist'
  | 'outro';

export type ScriptSegment = {
  id: string;
  role: ScriptSegmentRole;
  onScreenTitle: string;
  onScreenBullets: string[];
  narrationKo: string;
  targetSeconds: number;
};

export type EditorialRecord = {
  schemaVersion: 'editorial-record/v1';
  canonicalId: string;
  category: TechCategory;
  headlineKo: string;
  whatHappened: string;
  affectedProduct: string;
  whyItMatters: string;
  confirmedAffectedVersions: string;
  confirmedRemediation: string;
  developerChecklist: string[];
  officialSources: Array<{ label: string; url: string; trustTier: TrustTier }>;
  uncertainties: string[];
  claims: EditorialClaim[];
  koreanScript: {
    estimatedSeconds: number;
    segments: ScriptSegment[];
  };
  aiDisclosure: {
    assistedScript: boolean;
    syntheticVoice: boolean;
    containsAlteredRealisticMedia: boolean;
    disclosureTextKo: string;
  };
};

export type VerificationIssue = {
  level: 'error' | 'warning';
  code: string;
  message: string;
};

export type VerificationReport = {
  passed: boolean;
  requiresManualReview: boolean;
  checkedAt: string;
  issues: VerificationIssue[];
  verifiedSourceUrls: string[];
  verifiedIdentifiers: string[];
  sourceConflictDetected: boolean;
};

export type EpisodeRow = {
  episodeId: string;
  canonicalId: string;
  targetDateKst: string;
  state: EpisodeState;
  relevanceScore: number;
  selectionReasons: string[];
  advisoryRevisionAtDraft: number;
  advisoryHashAtDraft: string | null;
  ownerApproved: boolean;
  ownerApprovedAt: string | null;
  ownerApprovedBy: string | null;
  editorialRecord: EditorialRecord | null;
  verificationReport: VerificationReport | null;
  projectJson: unknown | null;
  youtubeMetadata: YouTubePublishMetadata | null;
  renderedVideoPath: string | null;
  thumbnailPath: string | null;
  captionsSrtPath: string | null;
  youtubeVideoId: string | null;
  publishedAt: string | null;
  revisionCount: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type YouTubePublishMetadata = {
  episodeId: string;
  canonicalId: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  defaultLanguage: 'ko';
  privacyStatus: 'private' | 'unlisted' | 'public';
  containsSyntheticMedia: boolean;
  disclosureSummaryKo: string;
  officialSources: Array<{ label: string; url: string }>;
  attributionNotes: string[];
  manualUploadChecklist: string[];
};

export type AiProviderKind =
  | 'gemini-free'
  | 'cloudflare-workers-ai'
  | 'manual-json';

export type BudgetConfig = {
  provider: AiProviderKind;
  freeTierOnly: boolean;
  allowSilentPaidFallback: false;
  maxDailyRequests: number;
  maxDailyInputTokens: number;
  maxDailyOutputTokens: number;
  maxDailyWorkersAiNeurons: number;
};

export type PipelineConfig = {
  scheduleTimezone: string;
  maxDailyTopics: number;
  minRelevanceScore: number;
  collectorMaxPagesPerSource: number;
  budget: BudgetConfig;
  geminiApiKey?: string;
  geminiModel: string;
  githubToken?: string;
  nvdApiKey?: string;
  youtubeAutoPublish: boolean;
  frilAssetsRoot?: string;
};

export type SourceConfigFile = {
  sources: {
    ghsa: {
      enabled: boolean;
      name: string;
      endpoint: string;
      ecosystems: string[];
      perPage: number;
      maxPagesPerRun: number;
    };
    nvd: {
      enabled: boolean;
      name: string;
      endpoint: string;
      resultsPerPage: number;
      maxPagesPerRun: number;
      lookbackDaysInitial: number;
    };
    osv: {
      enabled: boolean;
      name: string;
      endpoint: string;
      vulnEndpoint: string;
      watchlist: Array<{ ecosystem: string; name: string; category: TechCategory }>;
    };
    nodejs_rss: {
      enabled: boolean;
      name: string;
      endpoint: string;
      defaultCategory: TechCategory;
    };
    spring_rss: {
      enabled: boolean;
      name: string;
      endpoint: string;
      defaultCategory: TechCategory;
    };
    kubernetes_cve: {
      enabled: boolean;
      name: string;
      endpoint: string;
      defaultCategory: TechCategory;
    };
    cisa_kev: {
      enabled: boolean;
      name: string;
      endpoint: string;
    };
  };
  categories: Array<{
    id: TechCategory;
    labelKo: string;
    keywords: string[];
  }>;
};
