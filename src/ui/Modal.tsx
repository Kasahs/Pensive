// Gives Pensive's dialogs a native backdrop, focus handling, and light dismissal.
import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export default function Modal({ title, className, onClose, children }: { title: string; className: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return <dialog ref={ref} className={`modal ${className}`} aria-label={title} closedby="any" onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    {children}
  </dialog>;
}
