import { MutableRefObject, useEffect, useRef } from 'react';
import { configureDeviceDisabled } from '../api';
import { getMeta } from '../local';
import { AppData } from '../sync';
import { sameId } from '../types';
import type { Phase } from './startup';

/**
 * 0.8.7: the server answered «Устройство отключено»: `signOut` runs once, after the request that reported it (the sync
 * running now has to finish first), and only while the app is signed in or asks for the PIN.
 */
export function useDeviceDisabled(phaseRef: MutableRefObject<Phase>, signOut: (message: string) => Promise<void>) {
  const running = useRef(false);
  const latest = useRef(signOut);
  latest.current = signOut;
  useEffect(() => {
    configureDeviceDisabled(message => {
      if (running.current || !['ready', 'pin', 'setupPin'].includes(phaseRef.current)) return;
      running.current = true;
      setTimeout(() => { void latest.current(message).finally(() => { running.current = false; }); }, 0);
    });
    return () => configureDeviceDisabled(null);
  }, []);
}

/** A lesson created offline (`local:` id) is selected by its server id once the sync has mapped it. */
export function useMappedLesson(data: AppData | null, selectedLesson: string, setSelectedLesson: (update: (current: string) => string) => void) {
  useEffect(() => {
    if (!selectedLesson.startsWith('local:') || (data?.collections.lessons || []).some(lesson => sameId(lesson.id, selectedLesson))) return;
    void getMeta(`idmap:${selectedLesson}`).then(mapped => { if (mapped) setSelectedLesson(current => current === selectedLesson ? mapped : current); });
  }, [data, selectedLesson]);
}
