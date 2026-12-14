import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Spinner } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { errorMessage } from '@/lib/utils';
import { saveSharedText } from './shareReceiver';

/** PWA Web Share Target (GET): the browser opens this page with title/text/url parameters. */
export function ShareTargetPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    // Parameters arrive either in the hash route query or in the real query string.
    const real = new URLSearchParams(window.location.search);
    const get = (k: string) => params.get(k) ?? real.get(k);
    const parts = [get('title'), get('text'), get('url')].filter((v): v is string => !!v && !!v.trim());
    const unique = parts.filter((p, i) => !parts.some((q, j) => j !== i && q.includes(p) && q !== p));
    const text = Array.from(new Set(unique)).join('\n');
    (async () => {
      if (text) {
        try {
          await saveSharedText(text);
          toast.success('Saved to QuickDrop');
        } catch (err) {
          toast.error('Could not save', errorMessage(err));
        }
      }
      if (window.location.search) window.history.replaceState(null, '', window.location.pathname + '#/inbox');
      navigate('/inbox', { replace: true });
    })();
  }, [params, navigate]);
  return <div className="grid h-64 place-items-center"><Spinner className="size-8" /></div>;
}
