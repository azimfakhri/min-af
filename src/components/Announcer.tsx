import { useEffect, useRef, useState } from 'react';
import type { Notice } from '../useNotice';

const EVERY_MS = 5000;

/** Text that keeps changing while `active`: read at the start, every few seconds, then once at the end. */
function Progress({ text, id, active }: { text: string; id?: number; active: boolean }) {
  const [spoken, setSpoken] = useState('');
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
  }, [text]);
  useEffect(() => {
    if (!active) return;
    setSpoken(latest.current);
    const t = setInterval(() => setSpoken(latest.current), EVERY_MS);
    return () => {
      clearInterval(t);
      // Or the next run would start by reading out this one's progress.
      setSpoken('');
    };
  }, [active]);
  // The key makes a repeated message new text, or it wouldn't be read again.
  return <p role="status">{active ? spoken : text && <span key={id}>{text}</span>}</p>;
}

interface Props {
  /** Files done so far. */
  progress: string;
  working: boolean;
  /** Zipping, saving or sharing, while that runs. */
  action: string | null;
  /** How the last action ended, if no notice says so. */
  outcome: Notice | null;
  notice: Notice | null;
}

/**
 * Screen reader announcements. Always rendered, because text in a live region that has only just appeared is often not
 * read out.
 */
export function Announcer({ progress, working, action, outcome, notice }: Props) {
  return (
    <div className="sr-only">
      <Progress text={progress} active={working} />
      <Progress text={action ?? outcome?.text ?? ''} id={outcome?.id} active={action !== null} />
      <p role="status">{notice && <span key={notice.id}>{notice.text}</span>}</p>
    </div>
  );
}
