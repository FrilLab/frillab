import { loadPipelineConfig } from '../config.ts';
import { D1DbAdapter } from '../db/d1-adapter.ts';
import { PipelineRepository } from '../db/repository.ts';
import { runCollection } from '../collectors/index.ts';
import { runDeterministicSelection } from '../pipeline/select.ts';
import { checkAdvisoriesForCorrections } from '../workflow/corrections.ts';
import { createConfiguredAiProvider } from '../ai/index.ts';
import { generateWithCacheAndBudget } from '../ai/budget.ts';
import type { AiProvider } from '../ai/types.ts';
import type { WorkersAiBinding } from '../ai/workers-ai.ts';
import { buildEditorialPrompt } from '../editorial/prompt.ts';
import { parseManualEditorialJson } from '../ai/manual.ts';
import { verifyEditorialRecordAgainstSources } from '../editorial/verify.ts';
import { transitionEpisodeState } from '../workflow/state-machine.ts';
import { toKstDisplayTimestamp } from '../lib/time.ts';
import type { PipelineConfig } from '../types.ts';

export interface WorkerEnv {
  DB: D1Database;
  AI?: WorkersAiBinding;
  SCHEDULE_TIMEZONE?: string;
  AI_PROVIDER?: string;
  AI_FREE_TIER_ONLY?: string;
  AI_MAX_DAILY_REQUESTS?: string;
  AI_MAX_DAILY_INPUT_TOKENS?: string;
  AI_MAX_DAILY_OUTPUT_TOKENS?: string;
  MAX_DAILY_TOPICS?: string;
  MIN_RELEVANCE_SCORE?: string;
  COLLECTOR_MAX_PAGES_PER_SOURCE?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GITHUB_TOKEN?: string;
  NVD_API_KEY?: string;
  YOUTUBE_AUTO_PUBLISH?: string;
  WORKER_ADMIN_TOKEN?: string;
}

export async function draftPendingEpisodes(
  repo: PipelineRepository,
  config: PipelineConfig,
  aiProvider: AiProvider,
  options: { dateKst?: string; limit?: number } = {},
): Promise<{ drafted: string[]; deferred: string[] }> {
  const drafted: string[] = [];
  const deferred: string[] = [];

  // Pull both previously deferred/selected episodes and newly selected ones so
  // queued work automatically resumes after daily free-tier AI budgets reset.
  const pendingEpisodes = await repo.listEpisodesByStates(
    ['deferred_budget', 'selected'],
    options.limit ?? 20,
  );

  for (const ep of pendingEpisodes) {
    const advisory = await repo.getCanonicalAdvisory(ep.canonicalId);
    if (!advisory) continue;
    const rawSources = await repo.getRawAdvisoriesForCanonical(ep.canonicalId);
    const prompt = buildEditorialPrompt(advisory, rawSources);
    try {
      const gen = await generateWithCacheAndBudget(
        repo,
        aiProvider,
        config.budget,
        {
          episodeId: ep.episodeId,
          prompt,
        },
        options.dateKst,
      );

      if (gen.status === 'deferred_budget') {
        if (ep.state !== 'deferred_budget') {
          await transitionEpisodeState(
            repo,
            ep,
            'deferred_budget',
            'worker-cron',
            gen.reason,
          );
        }
        deferred.push(ep.episodeId);
        break;
      }

      const parsed = parseManualEditorialJson(gen.response.rawText);
      if (!parsed.valid || !parsed.record) {
        const targetForRevision =
          ep.state === 'deferred_budget'
            ? await transitionEpisodeState(
                repo,
                ep,
                'selected',
                'worker-cron',
                'Resumed deferred episode after budget reset',
              )
            : ep;
        await transitionEpisodeState(
          repo,
          targetForRevision,
          'needs_revision',
          'worker-cron',
          `AI JSON schema error: ${parsed.errors.join('; ')}`,
          {
            lastError: parsed.errors.join('; ').slice(0, 500),
          },
        );
        continue;
      }

      await repo.resolveOpenCorrectionsForEpisode(ep.episodeId);
      const draftedEp = await transitionEpisodeState(
        repo,
        ep,
        'drafted',
        'worker-cron',
        `Drafted via ${gen.response.provider} (${gen.response.model}, cache=${gen.response.fromCache})`,
        {
          editorialRecord: parsed.record,
          advisoryRevisionAtDraft: advisory.revision,
          advisoryHashAtDraft: advisory.contentHash,
          ownerApproved: false,
          ownerApprovedAt: null,
          ownerApprovedBy: null,
          verificationReport: null,
          projectJson: null,
          youtubeMetadata: null,
          renderedVideoPath: null,
          thumbnailPath: null,
          captionsSrtPath: null,
          lastError: null,
        },
      );

      const report = verifyEditorialRecordAgainstSources(
        parsed.record,
        advisory,
        rawSources,
      );
      await transitionEpisodeState(
        repo,
        draftedEp,
        report.passed && !report.requiresManualReview ? 'verified' : 'needs_review',
        'worker-verifier',
        report.passed
          ? 'Automated source verification passed; awaiting owner approval.'
          : `Verification issues: ${report.issues.map((i) => i.code).join(', ')}`,
        { verificationReport: report },
      );
      drafted.push(ep.episodeId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const targetForFailure =
        ep.state === 'deferred_budget'
          ? await transitionEpisodeState(
              repo,
              ep,
              'selected',
              'worker-cron',
              'Resumed deferred episode before failure handling',
            )
          : ep;
      await transitionEpisodeState(
        repo,
        targetForFailure,
        'failed',
        'worker-cron',
        `Drafting failed: ${msg}`,
        { lastError: msg.slice(0, 500) },
      );
    }
  }

  return { drafted, deferred };
}

async function runScheduledCycle(env: WorkerEnv) {
  const config = loadPipelineConfig({
    SCHEDULE_TIMEZONE: env.SCHEDULE_TIMEZONE,
    AI_PROVIDER: env.AI_PROVIDER,
    AI_FREE_TIER_ONLY: env.AI_FREE_TIER_ONLY,
    AI_MAX_DAILY_REQUESTS: env.AI_MAX_DAILY_REQUESTS,
    AI_MAX_DAILY_INPUT_TOKENS: env.AI_MAX_DAILY_INPUT_TOKENS,
    AI_MAX_DAILY_OUTPUT_TOKENS: env.AI_MAX_DAILY_OUTPUT_TOKENS,
    MAX_DAILY_TOPICS: env.MAX_DAILY_TOPICS,
    MIN_RELEVANCE_SCORE: env.MIN_RELEVANCE_SCORE,
    COLLECTOR_MAX_PAGES_PER_SOURCE: env.COLLECTOR_MAX_PAGES_PER_SOURCE,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GEMINI_MODEL: env.GEMINI_MODEL,
    GITHUB_TOKEN: env.GITHUB_TOKEN,
    NVD_API_KEY: env.NVD_API_KEY,
    YOUTUBE_AUTO_PUBLISH: env.YOUTUBE_AUTO_PUBLISH,
  });

  const repo = new PipelineRepository(new D1DbAdapter(env.DB));
  const collection = await runCollection(repo, config);
  const corrections = await checkAdvisoriesForCorrections(repo);
  const selection = await runDeterministicSelection(repo, config);

  const aiProvider = createConfiguredAiProvider(config, { workersAi: env.AI });
  const { drafted, deferred } = aiProvider
    ? await draftPendingEpisodes(repo, config, aiProvider)
    : { drafted: [] as string[], deferred: [] as string[] };

  return {
    timestampKst: toKstDisplayTimestamp(),
    collection,
    corrections,
    selection: {
      targetDateKst: selection.targetDateKst,
      selectedCount: selection.selectedEpisodes.length,
      skippedBecauseNoRelevantTopics: selection.skippedBecauseNoRelevantTopics,
    },
    drafted,
    deferred,
  };
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: WorkerEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runScheduledCycle(env));
  },

  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const repo = new PipelineRepository(new D1DbAdapter(env.DB));

    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({
        status: 'ok',
        service: 'frillab-security-news-collector',
        timestampKst: toKstDisplayTimestamp(),
      });
    }

    if (request.method === 'GET' && url.pathname === '/status') {
      const [cursors, episodes, corrections] = await Promise.all([
        repo.listCursors(),
        repo.listEpisodes(20),
        repo.listOpenCorrections(),
      ]);
      return Response.json({
        timestampKst: toKstDisplayTimestamp(),
        cursors,
        episodes: episodes.map((e) => ({
          episodeId: e.episodeId,
          canonicalId: e.canonicalId,
          state: e.state,
          ownerApproved: e.ownerApproved,
          youtubeVideoId: e.youtubeVideoId,
          updatedAt: e.updatedAt,
        })),
        openCorrections: corrections.length,
      });
    }

    if (request.method === 'POST' && url.pathname === '/admin/run') {
      if (!env.WORKER_ADMIN_TOKEN) {
        return Response.json(
          { error: 'Manual HTTP trigger is disabled (WORKER_ADMIN_TOKEN not set).' },
          { status: 403 },
        );
      }
      const auth = request.headers.get('authorization');
      if (auth !== `Bearer ${env.WORKER_ADMIN_TOKEN}`) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const result = await runScheduledCycle(env);
      return Response.json(result);
    }

    return Response.json({ error: 'Not found' }, { status: 404 });
  },
};
