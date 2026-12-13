import { useCallback, useState } from 'react';

/** `id` tells two identical messages apart, so the second is shown and read out too. */
export interface Notice {
  text: string;
  id: number;
}

let lastId = 0;

/** A message to the user, or none. */
export function useNotice() {
  const [notice, setState] = useState<Notice | null>(null);
  const setNotice = useCallback((text: string | null) => setState(text === null ? null : { text, id: ++lastId }), []);
  return [notice, setNotice] as const;
}
