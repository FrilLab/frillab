import type { ScriptSegment } from '../types.ts';
import type { FrilRemotionCaption } from './frilremotion-contract.ts';

function splitNarrationChunks(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= 34) {
      chunks.push(sentence);
      continue;
    }
    const words = sentence.split(/\s+/);
    let current = '';
    for (const w of words) {
      if ((current + ' ' + w).trim().length > 32 && current) {
        chunks.push(current.trim());
        current = w;
      } else {
        current = (current + ' ' + w).trim();
      }
    }
    if (current) chunks.push(current.trim());
  }
  return chunks.length > 0 ? chunks : [text.trim()];
}

export function buildSynchronizedCaptions(
  segments: Array<{
    segment: ScriptSegment;
    startFrame: number;
    durationInFrames: number;
  }>,
  fps: number,
): FrilRemotionCaption[] {
  const captions: FrilRemotionCaption[] = [];
  let index = 1;

  for (const item of segments) {
    const chunks = splitNarrationChunks(item.segment.narrationKo);
    const totalChars = Math.max(
      1,
      chunks.reduce((sum, c) => sum + c.length, 0),
    );
    let cursorFrame = item.startFrame;
    const endFrameLimit = item.startFrame + item.durationInFrames;

    chunks.forEach((chunk, i) => {
      const isLast = i === chunks.length - 1;
      const chunkFrames = isLast
        ? Math.max(12, endFrameLimit - cursorFrame)
        : Math.max(
            12,
            Math.round((chunk.length / totalChars) * item.durationInFrames),
          );
      const startFrame = cursorFrame;
      const endFrame = Math.min(endFrameLimit, startFrame + chunkFrames);
      const startMs = Math.round((startFrame / fps) * 1000);
      const endMs = Math.round((endFrame / fps) * 1000);

      captions.push({
        index: index++,
        startMs,
        endMs: Math.max(startMs + 200, endMs),
        startFrame,
        endFrame: Math.max(startFrame + 6, endFrame),
        text: chunk,
      });
      cursorFrame = endFrame;
    });
  }

  return captions;
}

function formatSrtTime(ms: number): string {
  const clamped = Math.max(0, ms);
  const hours = Math.floor(clamped / 3_600_000);
  const mins = Math.floor((clamped % 3_600_000) / 60_000);
  const secs = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function formatVttTime(ms: number): string {
  return formatSrtTime(ms).replace(',', '.');
}

export function renderSrt(captions: FrilRemotionCaption[]): string {
  return (
    captions
      .map(
        (c) =>
          `${c.index}\n${formatSrtTime(c.startMs)} --> ${formatSrtTime(c.endMs)}\n${c.text}\n`,
      )
      .join('\n') + '\n'
  );
}

export function renderVtt(captions: FrilRemotionCaption[]): string {
  const body = captions
    .map(
      (c) =>
        `${c.index}\n${formatVttTime(c.startMs)} --> ${formatVttTime(c.endMs)}\n${c.text}\n`,
    )
    .join('\n');
  return `WEBVTT\n\n${body}\n`;
}
