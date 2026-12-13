import { useEffect, useRef, useState } from 'react';

const EVERY_MS = 5000;

/**
 * Screen reader announcements. Always rendered, because text in a live region that has only just appeared is often not
 * read out. Progress changes with every file, so while `working` it's read every few seconds, then once at the end.
 */
export function Announcer({ progress, working, notice }: { progress: string; working: boolean; notice: string }) {
  const [spoken, setSpoken] = useState('');
  const latest = useRef(progress);
  useEffect(() => {
    latest.current = progress;
  }, [progress]);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => setSpoken(latest.current), EVERY_MS);
    return () => {
      clearInterval(t);
      // Or the next batch would start by reading out this one's progress.
      setSpoken('');
    };
  }, [working]);
  return (
    <div className="sr-only">
      <p role="status">{working ? spoken : progress}</p>
      <p role="status">{notice}</p>
    </div>
  );
}
