// filepath: extension/entrypoints/popup/Sheet.tsx
/** A page of the popup that slides over the main one. The bar at the top stays. */
import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './icons';
import { say } from './words';

interface SheetProps {
  id: string;
  title: string;
  isOpen: boolean;
  /** Pages under Settings come from the side, and the ones of the bottom bar from below. */
  from: 'side' | 'below';
  onClose: () => void;
  note?: string;
  children: ReactNode;
}

export function Sheet({ id, title, isOpen, from, onClose, note, children }: SheetProps) {
  const back = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    back.current?.focus({ preventScroll: true });
    return () => opener.current?.focus({ preventScroll: true });
  }, [isOpen]);

  return (
    <section id={id} className="cqd-sheet" data-from={from} data-open={isOpen} inert={!isOpen} aria-label={title}>
      <div className="cqd-sheet-head">
        <button type="button" className="cqd-round" ref={back} aria-label={say('back')} onClick={onClose}>
          <Icon name={from === 'side' ? 'back' : 'down'} />
        </button>
        <h2>{title}</h2>
        {note && <span>{note}</span>}
      </div>
      <div className="cqd-sheet-body">{children}</div>
    </section>
  );
}
