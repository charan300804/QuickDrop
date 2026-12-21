import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorState, PageHeader, Spinner } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { createPairing, pairingQrValue, type PairingTicket } from '@/services/pairing';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import type { Device, PairingSession } from '@/types/database';

/** Shows a short-lived (≈2 min), single-use pairing QR. Status updates arrive over Realtime. */
export function PairingPage() {
  const device = useSessionStore((s) => s.device);
  const [ticket, setTicket] = useState<PairingTicket | null>(null);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const generate = useCallback(async () => {
    setError(null);
    setTicket(null);
    try {
      const t = await createPairing(device?.id ?? null);
      setTicket(t);
      setSvg(await QRCode.toString(pairingQrValue(t.token), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [device?.id]);

  useEffect(() => { void generate(); }, [generate]);
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);

  // Realtime pushes updates into this query (see services/sync.ts); poll lightly as a fallback.
  const { data: session } = useQuery({
    queryKey: qk.pairing(ticket?.pairingId ?? 'none'),
    enabled: !!ticket,
    refetchInterval: (q) => ((q.state.data as PairingSession | null)?.consumed_by_device_id ? false : 4000),
    queryFn: async () => {
      const { data } = await supabase.from('device_pairing_sessions').select('*').eq('id', ticket!.pairingId).maybeSingle();
      return data as PairingSession | null;
    },
  });
  const linkedDevice = session?.consumed_by_device_id
    ? queryClient.getQueryData<Device[]>(qk.devices)?.find((d) => d.id === session.consumed_by_device_id)
    : undefined;

  const remaining = ticket ? Math.max(0, Math.round((new Date(ticket.expiresAt).getTime() - now) / 1000)) : 0;
  const expired = !!ticket && remaining === 0 && !session?.consumed_at;

  return (
    <div className="space-y-5">
      <PageHeader title="Link a device" description="Scan this code with QuickDrop on your phone to link it to your account." />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col items-center gap-4 pt-6">
            {error ? <ErrorState error={new Error(error)} onRetry={() => void generate()} /> : session?.consumed_at ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <CheckCircle2 className="size-14 text-success" />
                <p className="text-lg font-semibold">{session.consumed_by_device_id ? `${linkedDevice?.device_name ?? 'Device'} linked` : 'Code scanned — finishing…'}</p>
                <p className="text-sm text-muted-foreground">Both devices now sync in real time.</p>
                <div className="flex gap-2"><Link to="/devices"><Button variant="outline">View devices</Button></Link><Button onClick={() => void generate()}>Link another</Button></div>
              </div>
            ) : !ticket ? (
              <div className="grid size-64 place-items-center"><Spinner className="size-8" /></div>
            ) : (
              <>
                <div className={`size-64 rounded-2xl bg-white p-3 ${expired ? 'opacity-20 blur-sm' : ''}`} aria-label="Pairing QR code" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
                {expired ? (
                  <Button onClick={() => void generate()}><RefreshCw /> Generate a new code</Button>
                ) : (
                  <p className="text-sm text-muted-foreground">Expires in <strong className="tabular-nums">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</strong> · single use</p>
                )}
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4" /> How it works</CardTitle>
            <CardDescription>Treat this code like a password while it's on screen.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Open QuickDrop on your phone and choose <strong>Link with QR</strong> (sign-in screen) or <strong>Devices → Scan code</strong>.</li>
              <li>Scan this code. It is valid for about two minutes and works only once.</li>
              <li>The server verifies the code (only its SHA-256 hash is stored), signs the phone in to this account and registers it.</li>
              <li>Both devices start syncing. You can unlink any device at any time.</li>
            </ol>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
