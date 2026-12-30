import { useEffect, useState } from 'react';
import type { FileProbe } from './mediaFormat';
/**
 * #2905. Asks the file's host whether the file is there, once an image has
 * failed to draw. The failed `<img>` cannot say why: a type this browser cannot
 * decode and a file that was deleted look the same. A HEAD request tells them
 * apart without downloading the file: 404 or 410 means gone, any other answer
 * means the file exists, and no answer at all (offline, blocked) is "unknown",
 * never "gone".
 *
 * Idle until `enabled`, so a gallery of working pictures makes no extra
 * requests. `checking` is returned from the render the failure is seen in, so
 * the screen says it is checking before it says anything else.
 */
export function useFileProbe(url: string | undefined, enabled: boolean): FileProbe {
  const [result, setResult] = useState<{ url: string; probe: Exclude<FileProbe, 'checking'> } | null>(null);
  useEffect(() => {
    if (!enabled || url === undefined) return;
    if (typeof fetch !== 'function') return;
    const controller = new AbortController();
    fetch(url, { method: 'HEAD', signal: controller.signal })
      .then((resp) => {
        setResult({ url, probe: resp.status === 404 || resp.status === 410 ? 'missing' : resp.ok ? 'exists' : 'unknown' });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ url, probe: 'unknown' });
      });
    return () => controller.abort();
  }, [url, enabled]);
  if (!enabled || url === undefined || typeof fetch !== 'function') return 'unknown';
  return result !== null && result.url === url ? result.probe : 'checking';
}
