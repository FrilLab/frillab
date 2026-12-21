import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { EditorialRecord } from '../types.ts';

export type PreparedNarrationAudio = {
  path: string | null;
  durationSeconds: number | null;
  origin: 'prepared-audio' | 'external-tts' | 'local-tts' | 'none';
  notes: string;
};

export function probeAudioDurationSeconds(audioPath: string): number | null {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        audioPath,
      ],
      { encoding: 'utf8' },
    ).trim();
    const parsed = Number.parseFloat(out);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function prepareEpisodeAudio(params: {
  episodeDir: string;
  record: EditorialRecord;
  preparedAudioPath?: string;
  externalTtsPath?: string;
  synthesizeLocalMacOsTts?: boolean;
}): PreparedNarrationAudio {
  const audioDir = join(params.episodeDir, 'audio');
  mkdirSync(audioDir, { recursive: true });

  const supplied = params.preparedAudioPath ?? params.externalTtsPath;
  if (supplied) {
    const absSupplied = resolve(supplied);
    if (!existsSync(absSupplied)) {
      throw new Error(`Supplied audio file not found: ${absSupplied}`);
    }
    const ext = extname(absSupplied) || '.m4a';
    const dest = join(audioDir, `narration${ext}`);
    copyFileSync(absSupplied, dest);
    const durationSeconds = probeAudioDurationSeconds(dest);
    return {
      path: dest,
      durationSeconds,
      origin: params.preparedAudioPath ? 'prepared-audio' : 'external-tts',
      notes: `Loaded supplied audio from ${absSupplied}`,
    };
  }

  if (params.synthesizeLocalMacOsTts && process.platform === 'darwin') {
    const fullNarration = params.record.koreanScript.segments
      .map((s) => s.narrationKo)
      .join(' ');
    const aiffPath = join(audioDir, 'narration.aiff');
    const wavPath = join(audioDir, 'narration.wav');
    try {
      execFileSync('say', ['-v', 'Yuna', '-r', '195', '-o', aiffPath, fullNarration], {
        stdio: 'pipe',
      });
      execFileSync(
        'ffmpeg',
        ['-y', '-i', aiffPath, '-ar', '44100', '-ac', '2', wavPath],
        { stdio: 'pipe' },
      );
      if (existsSync(aiffPath)) unlinkSync(aiffPath);
      const durationSeconds = probeAudioDurationSeconds(wavPath);
      return {
        path: wavPath,
        durationSeconds,
        origin: 'local-tts',
        notes: 'Generated Korean narration via macOS Yuna TTS (local zero-cost fallback).',
      };
    } catch (err) {
      return {
        path: null,
        durationSeconds: null,
        origin: 'none',
        notes: `Local TTS unavailable (${err instanceof Error ? err.message : String(err)}); video built with silent track ready for prepared audio.`,
      };
    }
  }

  return {
    path: null,
    durationSeconds: null,
    origin: 'none',
    notes: 'No audio supplied; ready to attach prepared audio or external TTS via --audio <path>.',
  };
}
