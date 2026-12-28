import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useState } from 'react';
import { useCopy } from './ui';

const splitKey = 'frillab:editor-split';
const MIN = 20;
const MAX = 80;
const clamp = (value: number) => Math.round(Math.min(MAX, Math.max(MIN, value)) * 10) / 10;
const remembered = () => {
  const value = Number(localStorage.getItem(splitKey));
  return value ? clamp(value) : 50;
};

/** Two panes with a divider to drag. Small windows show one pane at a time, without it. */
export function Split({ pane, left, right }: { pane: string; left: ReactNode; right: ReactNode }) {
  const [t] = useCopy();
  const [share, setShare] = useState(remembered);
  useEffect(() => localStorage.setItem(splitKey, String(share)), [share]);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const divider = event.currentTarget;
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const box = divider.parentElement!.getBoundingClientRect();
    const width = divider.offsetWidth;
    setShare(clamp(((event.clientX - box.left - width / 2) / (box.width - width)) * 100));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = { ArrowLeft: share - 2, ArrowRight: share + 2, Home: MIN, End: MAX, Enter: 50 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setShare(clamp(next));
  };
  return (
    <div className="panes" data-pane={pane} style={{ '--left': share + 'fr', '--right': 100 - share + 'fr' } as CSSProperties}>
      {left}
      <div
        className="divider" role="separator" tabIndex={0} title={t.resizeHint}
        aria-orientation="vertical" aria-label={t.resize} aria-valuemin={MIN} aria-valuemax={MAX} aria-valuenow={Math.round(share)}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onDoubleClick={() => setShare(50)} onKeyDown={onKeyDown}
      />
      {right}
    </div>
  );
}
