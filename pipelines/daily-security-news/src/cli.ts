import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPipelineConfig } from './config.ts';
import { LocalSqliteAdapter } from './db/sqlite-adapter.ts';
import { PipelineRepository } from './db/repository.ts';
import { runCollection } from './collectors/index.ts';
import { runDeterministicSelection } from './pipeline/select.ts';
import { buildEditorialPrompt } from './editorial/prompt.ts';
import { verifyEditorialRecordAgainstSources } from './editorial/verify.ts';
import { createConfiguredAiProvider } from './ai/index.ts';
import { generateWithCacheAndBudget } from './ai/budget.ts';
import { createManualPromptPack, parseManualEditorialJson } from './ai/manual.ts';
import { transitionEpisodeState } from './workflow/state-machine.ts';
import { checkAdvisoriesForCorrections } from './workflow/corrections.ts';
import { buildFrilRemotionProjectForEpisode } from './video/project-builder.ts';
import { renderFrilRemotionProject } from './video/render.ts';
import {
  generateYouTubeMetadata,
  writeManualUploadBundle,
} from './publish/metadata.ts';
import { uploadEpisodeToYouTubeDraft } from './publish/youtube.ts';
import type { FrilRemotionProjectV1 } from './video/frilremotion-contract.ts';
import { sha256Hex, stableStringify } from './lib/hash.ts';
import { toKstDisplayTimestamp } from './lib/time.ts';

const DOWNSTREAM_ARTIFACT_RESET = {
  ownerApproved: false,
  ownerApprovedAt: null,
  ownerApprovedBy: null,
  verificationReport: null,
  projectJson: null,
  youtubeMetadata: null,
  renderedVideoPath: null,
  thumbnailPath: null,
  captionsSrtPath: null,
} as const;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, '..');

function parseArgs(argv: string[]): {
  command: string;
  flags: Record<string, string | boolean>;
} {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return { command, flags };
}

function loadDotEnvIfPresent(): void {
  const envPath = join(PROJECT_ROOT, '.env');
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!(k in process.env)) {
      process.env[k] = v;
    }
  }
}

async function openLocalRepo() {
  loadDotEnvIfPresent();
  const dbPath = resolve(
    PROJECT_ROOT,
    process.env.LOCAL_DB_PATH || './data/security-news.sqlite',
  );
  const adapter = new LocalSqliteAdapter(dbPath);
  await adapter.applyMigrationFile(join(PROJECT_ROOT, 'migrations/0001_init.sql'));
  const repo = new PipelineRepository(adapter);
  const config = loadPipelineConfig(process.env);
  return { adapter, repo, config };
}

function getEpisodeDir(episodeId: string): string {
  return join(PROJECT_ROOT, 'episodes', episodeId);
}

function requireFlag(flags: Record<string, string | boolean>, name: string): string {
  const val = flags[name];
  if (typeof val !== 'string' || !val.trim()) {
    throw new Error(`Missing required flag: --${name}`);
  }
  return val.trim();
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (command === 'help' || command === '--help') {
    console.log(`FrilLab Daily Security News Pipeline CLI

Commands:
  collect [--sources ghsa,nvd,osv,nodejs_rss,spring_rss,kubernetes_cve,cisa_kev]
  select [--max 3] [--date YYYY-MM-DD]
  draft --episode <episodeId>
  import-draft --episode <episodeId> --file <editorial-record.json>
  verify --episode <episodeId>
  approve --episode <episodeId> [--by <ownerName>] [--note <text>]
  reject --episode <episodeId> --reason <text>
  revise --episode <episodeId> --note <text>
  build-project --episode <episodeId> [--audio <path>] [--external-tts <path>] [--local-tts] [--frilassets <dir>]
  render --episode <episodeId> [--chrome <path>]
  package --episode <episodeId>
  mark-published --episode <episodeId> --video-id <youtubeVideoId>
  upload-youtube --episode <episodeId> --confirm-upload [--privacy private|unlisted]
  check-corrections
  status`);
    return;
  }

  const { adapter, repo, config } = await openLocalRepo();
  try {
    if (command === 'collect') {
      const sources =
        typeof flags.sources === 'string'
          ? flags.sources.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined;
      const report = await runCollection(repo, config, { sources });
      const corrections = await checkAdvisoriesForCorrections(repo);
      console.log(JSON.stringify({ report, corrections }, null, 2));
      return;
    }

    if (command === 'select') {
      const maxTopics =
        typeof flags.max === 'string' ? Number.parseInt(flags.max, 10) : undefined;
      const targetDateKst =
        typeof flags.date === 'string' ? flags.date : undefined;
      const res = await runDeterministicSelection(repo, config, {
        maxTopics,
        targetDateKst,
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (command === 'draft') {
      const episodeId = requireFlag(flags, 'episode');
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      const advisory = await repo.getCanonicalAdvisory(ep.canonicalId);
      if (!advisory) throw new Error(`Canonical advisory not found: ${ep.canonicalId}`);
      const rawSources = await repo.getRawAdvisoriesForCanonical(ep.canonicalId);

      const prompt = buildEditorialPrompt(advisory, rawSources);
      const episodeDir = getEpisodeDir(episodeId);
      mkdirSync(episodeDir, { recursive: true });

      const pack = createManualPromptPack(episodeId, advisory.canonicalId, prompt);
      const packPath = join(episodeDir, 'ai-prompt-pack.json');
      writeFileSync(packPath, JSON.stringify(pack, null, 2), 'utf8');

      const aiProvider = createConfiguredAiProvider(config);
      if (!aiProvider) {
        console.log(
          JSON.stringify(
            {
              mode: 'manual-json',
              episodeId,
              promptPackPath: packPath,
              injectionAlerts: prompt.injectionAlerts,
              nextStep: `Generate editorial-record/v1 JSON and run: npm run cli -- import-draft --episode ${episodeId} --file <draft.json>`,
            },
            null,
            2,
          ),
        );
        return;
      }

      const gen = await generateWithCacheAndBudget(repo, aiProvider, config.budget, {
        episodeId,
        prompt,
      });
      if (gen.status === 'deferred_budget') {
        await transitionEpisodeState(
          repo,
          ep,
          'deferred_budget',
          'cli-drafter',
          gen.reason,
        );
        console.log(
          JSON.stringify(
            {
              status: 'deferred_budget',
              reason: gen.reason,
              manualFallbackPack: packPath,
            },
            null,
            2,
          ),
        );
        return;
      }

      const parsed = parseManualEditorialJson(gen.response.rawText);
      if (!parsed.valid || !parsed.record) {
        throw new Error(`AI response failed schema validation: ${parsed.errors.join('; ')}`);
      }
      const recordPath = join(episodeDir, 'editorial-record.json');
      writeFileSync(recordPath, JSON.stringify(parsed.record, null, 2), 'utf8');
      await repo.resolveOpenCorrectionsForEpisode(episodeId);
      await transitionEpisodeState(
        repo,
        ep,
        'drafted',
        'cli-drafter',
        `Drafted via ${gen.response.provider} (${gen.response.model}, fromCache=${gen.response.fromCache})`,
        {
          ...DOWNSTREAM_ARTIFACT_RESET,
          editorialRecord: parsed.record,
          advisoryRevisionAtDraft: advisory.revision,
          advisoryHashAtDraft: advisory.contentHash,
          revisionCount: ep.revisionCount + 1,
        },
      );
      console.log(
        JSON.stringify(
          {
            status: 'drafted',
            episodeId,
            recordPath,
            fromCache: gen.response.fromCache,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (command === 'import-draft') {
      const episodeId = requireFlag(flags, 'episode');
      const file = resolve(requireFlag(flags, 'file'));
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      const advisory = await repo.getCanonicalAdvisory(ep.canonicalId);
      if (!advisory) throw new Error(`Canonical advisory not found: ${ep.canonicalId}`);

      const rawText = readFileSync(file, 'utf8');
      const parsed = parseManualEditorialJson(rawText);
      if (!parsed.valid || !parsed.record) {
        throw new Error(
          `Manual draft JSON failed validation:\n- ${parsed.errors.join('\n- ')}`,
        );
      }

      const episodeDir = getEpisodeDir(episodeId);
      mkdirSync(episodeDir, { recursive: true });
      const destPath = join(episodeDir, 'editorial-record.json');
      writeFileSync(destPath, JSON.stringify(parsed.record, null, 2), 'utf8');

      await repo.resolveOpenCorrectionsForEpisode(episodeId);
      await transitionEpisodeState(
        repo,
        ep,
        'drafted',
        'owner-manual-json',
        `Imported validated manual editorial JSON from ${file}`,
        {
          ...DOWNSTREAM_ARTIFACT_RESET,
          editorialRecord: parsed.record,
          advisoryRevisionAtDraft: advisory.revision,
          advisoryHashAtDraft: advisory.contentHash,
          revisionCount: ep.revisionCount + 1,
        },
      );
      console.log(
        JSON.stringify(
          {
            status: 'drafted',
            episodeId,
            recordPath: destPath,
            warnings: parsed.warnings,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (command === 'verify') {
      const episodeId = requireFlag(flags, 'episode');
      const ep = await repo.getEpisode(episodeId);
      if (!ep || !ep.editorialRecord) {
        throw new Error(`Episode ${episodeId} has no editorial record to verify.`);
      }
      const advisory = await repo.getCanonicalAdvisory(ep.canonicalId);
      if (!advisory) throw new Error(`Advisory ${ep.canonicalId} not found.`);
      const rawSources = await repo.getRawAdvisoriesForCanonical(ep.canonicalId);

      const report = verifyEditorialRecordAgainstSources(
        ep.editorialRecord,
        advisory,
        rawSources,
      );
      const nextState =
        report.passed && !report.requiresManualReview ? 'verified' : 'needs_review';
      await transitionEpisodeState(
        repo,
        ep,
        nextState,
        'source-verifier',
        report.passed
          ? 'Verification completed.'
          : `Failed verification: ${report.issues.map((i) => i.code).join(', ')}`,
        { verificationReport: report },
      );

      const episodeDir = getEpisodeDir(episodeId);
      mkdirSync(episodeDir, { recursive: true });
      writeFileSync(
        join(episodeDir, 'verification-report.json'),
        JSON.stringify(report, null, 2),
        'utf8',
      );
      console.log(JSON.stringify({ episodeId, state: nextState, report }, null, 2));
      return;
    }

    if (command === 'approve') {
      const episodeId = requireFlag(flags, 'episode');
      const by = typeof flags.by === 'string' ? flags.by : 'channel-owner';
      const note = typeof flags.note === 'string' ? flags.note : 'Owner verified and approved.';
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      if (ep.state === 'needs_review') {
        const verified = await transitionEpisodeState(
          repo,
          ep,
          'verified',
          by,
          `Owner manually resolved review flags: ${note}`,
        );
        await transitionEpisodeState(repo, verified, 'approved', by, note, {
          ownerApproved: true,
          ownerApprovedAt: new Date().toISOString(),
          ownerApprovedBy: by,
        });
      } else {
        await transitionEpisodeState(repo, ep, 'approved', by, note, {
          ownerApproved: true,
          ownerApprovedAt: new Date().toISOString(),
          ownerApprovedBy: by,
        });
      }
      console.log(JSON.stringify({ episodeId, state: 'approved', ownerApprovedBy: by }, null, 2));
      return;
    }

    if (command === 'reject') {
      const episodeId = requireFlag(flags, 'episode');
      const reason = requireFlag(flags, 'reason');
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      await transitionEpisodeState(repo, ep, 'rejected', 'owner', reason);
      console.log(JSON.stringify({ episodeId, state: 'rejected', reason }, null, 2));
      return;
    }

    if (command === 'revise') {
      const episodeId = requireFlag(flags, 'episode');
      const note = requireFlag(flags, 'note');
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      await transitionEpisodeState(repo, ep, 'needs_revision', 'owner', note, {
        ...DOWNSTREAM_ARTIFACT_RESET,
      });
      console.log(JSON.stringify({ episodeId, state: 'needs_revision', note }, null, 2));
      return;
    }

    if (command === 'build-project') {
      const episodeId = requireFlag(flags, 'episode');
      const ep = await repo.getEpisode(episodeId);
      if (!ep || !ep.editorialRecord) {
        throw new Error(`Episode ${episodeId} has no editorial record.`);
      }
      if (!ep.ownerApproved && ep.state !== 'approved') {
        throw new Error(
          `Episode ${episodeId} must be approved before building the production FrilRemotion project (current state: ${ep.state}).`,
        );
      }
      const advisory = await repo.getCanonicalAdvisory(ep.canonicalId);
      if (!advisory) throw new Error(`Advisory ${ep.canonicalId} not found.`);

      const frilAssetsRoot =
        typeof flags.frilassets === 'string'
          ? resolve(flags.frilassets)
          : config.frilAssetsRoot
            ? resolve(PROJECT_ROOT, config.frilAssetsRoot)
            : resolve(PROJECT_ROOT, '../../../../frilassets/emperor');

      const built = await buildFrilRemotionProjectForEpisode({
        episodeId,
        episodeDir: getEpisodeDir(episodeId),
        advisory,
        record: ep.editorialRecord,
        frilAssetsRoot,
        preparedAudioPath: typeof flags.audio === 'string' ? flags.audio : undefined,
        externalTtsPath:
          typeof flags['external-tts'] === 'string'
            ? flags['external-tts']
            : undefined,
        synthesizeLocalMacOsTts: Boolean(flags['local-tts']),
      });

      await repo.updateEpisodeFields(episodeId, {
        projectJson: built.project,
        captionsSrtPath: built.srtPath,
      });

      console.log(
        JSON.stringify(
          {
            episodeId,
            projectJsonPath: built.projectJsonPath,
            srtPath: built.srtPath,
            vttPath: built.vttPath,
            durationSeconds: built.project.meta.durationInFrames / built.project.meta.fps,
            audio: built.audio,
            frilAssetsFollowups: built.assetsBundle.followups.length,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (command === 'render') {
      const episodeId = requireFlag(flags, 'episode');
      const ep = await repo.getEpisode(episodeId);
      if (!ep || !ep.editorialRecord || !ep.projectJson) {
        throw new Error(
          `Episode ${episodeId} has no built FrilRemotion project. Run build-project first.`,
        );
      }
      if (!ep.ownerApproved) {
        throw new Error(
          `Episode ${episodeId} must be approved by the owner before rendering.`,
        );
      }
      const project = ep.projectJson as FrilRemotionProjectV1;
      const currentRecordHash = await sha256Hex(stableStringify(ep.editorialRecord));
      if (
        !project.meta.editorialRecordHash ||
        project.meta.editorialRecordHash !== currentRecordHash
      ) {
        throw new Error(
          `Stale FrilRemotion project detected for ${episodeId}. Rebuild with "build-project" after editorial revisions before rendering.`,
        );
      }
      const chromeExecutable =
        typeof flags.chrome === 'string'
          ? flags.chrome
          : process.env.REMOTION_CHROME_EXECUTABLE ||
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

      const result = renderFrilRemotionProject({
        consumerRootDir: PROJECT_ROOT,
        episodeDir: getEpisodeDir(episodeId),
        project,
        chromeExecutable,
      });

      await transitionEpisodeState(
        repo,
        ep,
        'rendered',
        'remotion-renderer',
        `Rendered ${result.probe.width}x${result.probe.height} (${result.probe.durationSeconds.toFixed(1)}s, audio=${result.probe.hasAudio})`,
        {
          renderedVideoPath: result.videoPath,
          thumbnailPath: result.verticalThumbnailPath,
        },
      );

      console.log(JSON.stringify({ episodeId, state: 'rendered', result }, null, 2));
      return;
    }

    if (command === 'package') {
      const episodeId = requireFlag(flags, 'episode');
      const ep = await repo.getEpisode(episodeId);
      if (!ep || !ep.editorialRecord || !ep.projectJson) {
        throw new Error(`Episode ${episodeId} is missing editorial record or project JSON.`);
      }
      if (ep.state !== 'rendered' && ep.state !== 'ready_for_upload') {
        throw new Error(
          `Episode ${episodeId} must be rendered before packaging (current state: ${ep.state}).`,
        );
      }
      const project = ep.projectJson as FrilRemotionProjectV1;
      const currentRecordHash = await sha256Hex(stableStringify(ep.editorialRecord));
      if (
        !project.meta.editorialRecordHash ||
        project.meta.editorialRecordHash !== currentRecordHash
      ) {
        throw new Error(
          `Cannot package ${episodeId}: built project does not match the current editorial record. Re-run build-project and render first.`,
        );
      }
      const advisory = await repo.getCanonicalAdvisory(ep.canonicalId);
      if (!advisory) throw new Error(`Advisory ${ep.canonicalId} not found.`);

      const metadata = generateYouTubeMetadata({
        episodeId,
        advisory,
        record: ep.editorialRecord,
        project,
      });
      const files = writeManualUploadBundle({
        episodeDir: getEpisodeDir(episodeId),
        metadata,
      });

      await transitionEpisodeState(
        repo,
        ep,
        'ready_for_upload',
        'upload-packager',
        'Prepared manual YouTube upload bundle.',
        { youtubeMetadata: metadata },
      );

      console.log(
        JSON.stringify(
          {
            episodeId,
            state: 'ready_for_upload',
            ...files,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (command === 'mark-published') {
      const episodeId = requireFlag(flags, 'episode');
      const videoId = requireFlag(flags, 'video-id');
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      const duplicate = await repo.getEpisodeByYouTubeVideoId(videoId);
      if (duplicate && duplicate.episodeId !== episodeId) {
        throw new Error(
          `YouTube video ID ${videoId} is already linked to episode ${duplicate.episodeId}.`,
        );
      }
      await transitionEpisodeState(
        repo,
        ep,
        'published',
        'owner-manual-upload',
        `Recorded manually uploaded YouTube video ID ${videoId}`,
        {
          youtubeVideoId: videoId,
          publishedAt: new Date().toISOString(),
        },
      );
      console.log(JSON.stringify({ episodeId, state: 'published', youtubeVideoId: videoId }, null, 2));
      return;
    }

    if (command === 'upload-youtube') {
      const episodeId = requireFlag(flags, 'episode');
      const ep = await repo.getEpisode(episodeId);
      if (!ep) throw new Error(`Episode not found: ${episodeId}`);
      const privacy =
        flags.privacy === 'unlisted' ? 'unlisted' : 'private';
      const result = await uploadEpisodeToYouTubeDraft(repo, {
        episode: ep,
        config,
        explicitConfirmFlag: Boolean(flags['confirm-upload']),
        privacyStatus: privacy,
        oauthAccessToken: process.env.YOUTUBE_OAUTH_ACCESS_TOKEN,
      });
      console.log(JSON.stringify({ episodeId, ...result }, null, 2));
      return;
    }

    if (command === 'check-corrections') {
      const res = await checkAdvisoriesForCorrections(repo);
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (command === 'status') {
      const [cursors, episodes, corrections, advisories] = await Promise.all([
        repo.listCursors(),
        repo.listEpisodes(30),
        repo.listOpenCorrections(),
        repo.listCanonicalAdvisories(500),
      ]);
      console.log(
        JSON.stringify(
          {
            timestampKst: toKstDisplayTimestamp(),
            canonicalAdvisoryCount: advisories.length,
            cursors,
            episodes: episodes.map((e) => ({
              episodeId: e.episodeId,
              canonicalId: e.canonicalId,
              state: e.state,
              score: e.relevanceScore,
              ownerApproved: e.ownerApproved,
              renderedVideoPath: e.renderedVideoPath,
              youtubeVideoId: e.youtubeVideoId,
            })),
            openCorrections: corrections.length,
          },
          null,
          2,
        ),
      );
      return;
    }

    throw new Error(`Unknown command: ${command}. Run with --help.`);
  } finally {
    await adapter.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
