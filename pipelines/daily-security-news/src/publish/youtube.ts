import { existsSync, readFileSync } from 'node:fs';
import type { PipelineRepository } from '../db/repository.ts';
import type { EpisodeRow, PipelineConfig } from '../types.ts';
import { transitionEpisodeState } from '../workflow/state-machine.ts';

export type YouTubeUploadRequest = {
  episode: EpisodeRow;
  config: PipelineConfig;
  explicitConfirmFlag: boolean;
  privacyStatus?: 'private' | 'unlisted';
  oauthAccessToken?: string;
  fetchImpl?: typeof fetch;
};

export type YouTubeUploadGuardResult = {
  allowed: boolean;
  reasons: string[];
};

/**
 * Safety gate for optional YouTube Data API v3 uploads.
 * Automatic public publishing is intentionally blocked by default.
 */
export function evaluateYouTubeUploadGuards(
  req: YouTubeUploadRequest,
): YouTubeUploadGuardResult {
  const reasons: string[] = [];

  if (!req.explicitConfirmFlag) {
    reasons.push('Missing explicit --confirm-upload operator flag.');
  }
  if (!req.episode.ownerApproved) {
    reasons.push('Episode has not been approved by the channel owner.');
  }
  if (req.episode.state !== 'ready_for_upload') {
    reasons.push(
      `Episode state must be "ready_for_upload" (current: "${req.episode.state}").`,
    );
  }
  if (req.episode.youtubeVideoId) {
    reasons.push(
      `Duplicate upload prevented: episode already linked to YouTube video ID ${req.episode.youtubeVideoId}.`,
    );
  }
  if (!req.episode.renderedVideoPath || !existsSync(req.episode.renderedVideoPath)) {
    reasons.push('Rendered MP4 file does not exist on disk.');
  }
  if (!req.episode.youtubeMetadata) {
    reasons.push('YouTube metadata package has not been generated.');
  }
  if (
    req.privacyStatus &&
    req.privacyStatus !== 'private' &&
    req.privacyStatus !== 'unlisted'
  ) {
    reasons.push(
      'API upload is restricted to "private" or "unlisted" during initial operations; switch to public manually in YouTube Studio.',
    );
  }
  if (!req.oauthAccessToken) {
    reasons.push(
      'Missing OAuth access token. Manual upload via upload-bundle/ is the default working path.',
    );
  }

  return { allowed: reasons.length === 0, reasons };
}

export async function uploadEpisodeToYouTubeDraft(
  repo: PipelineRepository,
  req: YouTubeUploadRequest,
): Promise<{ videoId: string; privacyStatus: 'private' | 'unlisted' }> {
  const guard = evaluateYouTubeUploadGuards(req);
  if (!guard.allowed) {
    throw new Error(`YouTube API upload blocked:\n- ${guard.reasons.join('\n- ')}`);
  }

  const fetchFn = req.fetchImpl ?? fetch;
  const privacy = req.privacyStatus ?? 'private';
  const meta = req.episode.youtubeMetadata!;
  const videoBytes = readFileSync(req.episode.renderedVideoPath!);

  // Step 1: Initiate resumable upload session
  const initRes = await fetchFn(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${req.oauthAccessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(videoBytes.byteLength),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title: meta.title,
          description: meta.description,
          tags: meta.tags,
          categoryId: meta.categoryId,
          defaultLanguage: meta.defaultLanguage,
        },
        status: {
          privacyStatus: privacy,
          selfDeclaredMadeForKids: false,
          containsSyntheticMedia: meta.containsSyntheticMedia,
        },
      }),
    },
  );

  if (!initRes.ok) {
    throw new Error(`YouTube upload session init failed: HTTP ${initRes.status}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube API did not return resumable upload Location header.');
  }

  // Step 2: Upload MP4 bytes
  const uploadRes = await fetchFn(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(videoBytes.byteLength),
    },
    body: videoBytes,
  });

  if (!uploadRes.ok) {
    throw new Error(`YouTube video byte upload failed: HTTP ${uploadRes.status}`);
  }

  const body = (await uploadRes.json()) as { id?: string };
  if (!body.id) {
    throw new Error('YouTube API response did not include a verified video ID.');
  }

  await transitionEpisodeState(
    repo,
    req.episode,
    'published',
    'youtube-api-uploader',
    `Uploaded as ${privacy} to YouTube (videoId=${body.id})`,
    {
      youtubeVideoId: body.id,
      publishedAt: new Date().toISOString(),
    },
  );

  return { videoId: body.id, privacyStatus: privacy };
}
