import { useEffect, useRef, useState } from 'react';
import { useCopy } from './ui';

export const isMarkdown = (file: File) => /\.(md|markdown)$/i.test(file.name);

/**
 * Takes files dropped anywhere on the page, before any field sees them. `take` returns false
 * to leave them to the page. Shows a hint while something that may be Markdown is dragged.
 */
export function FileDrop({ take }: { take: (files: File[]) => boolean }) {
  const [t] = useCopy();
  const [over, setOver] = useState(false);
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  });
  useEffect(() => {
    const onOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      // Names are hidden until the drop, and many systems know no type for .md files.
      setOver([...event.dataTransfer.items].some((item) => item.kind === 'file' && (!item.type || item.type.startsWith('text/'))));
    };
    const onLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    };
    const onDrop = (event: DragEvent) => {
      setOver(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length || !latest.current(files)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    addEventListener('dragover', onOver, true);
    addEventListener('dragleave', onLeave, true);
    addEventListener('drop', onDrop, true);
    return () => {
      removeEventListener('dragover', onOver, true);
      removeEventListener('dragleave', onLeave, true);
      removeEventListener('drop', onDrop, true);
    };
  }, []);
  return over ? <p className="drop-hint">{t.dropMarkdown}</p> : null;
}
