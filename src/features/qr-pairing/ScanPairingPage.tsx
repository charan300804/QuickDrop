import { ArrowLeft, CheckCircle2, ScanLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { adapters } from '@/adapters';
import { Logo } from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, Field, Input } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/utils';
import { parsePairingCode, redeemPairing } from '@/services/pairing';
import { useSessionStore } from '@/services/session';

export function ScanPairingPage() {
  const navigate = useNavigate();
  const signedIn = !!useSessionStore((s) => s.session);
  const [canScan, setCanScan] = useState(false);
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => { void adapters.qr.isSupported().then(setCanScan).catch(() => setCanScan(false)); }, []);

  const redeem = async (raw: string) => {
    const token = parsePairingCode(raw);
    if (!token) return setError('That is not a QuickDrop pairing code.');
    setBusy(true);
    setError(null);
    try {
      await redeemPairing(token);
      setDone(true);
      setTimeout(() => navigate('/', { replace: true }), 1500);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const scan = async () => {
    setError(null);
    try {
      const value = await adapters.qr.scan();
      if (value) await redeem(value);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="safe-top mx-auto max-w-md space-y-5 p-4">
      <Button variant="ghost" size="sm" onClick={() => navigate(signedIn ? '/devices' : '/login')}><ArrowLeft /> Back</Button>
      <div className="flex flex-col items-center text-center">
        <Logo className="mb-3 size-12" />
        <h1 className="text-2xl font-semibold">Link with QR code</h1>
        <p className="mt-1 text-sm text-muted-foreground">On your computer open QuickDrop → Devices → Link a device, then scan the code shown there.</p>
      </div>
      <Card>
        <CardContent className="space-y-4 pt-5">
          {done ? (
            <div className="flex flex-col items-center gap-2 py-6"><CheckCircle2 className="size-12 text-success" /><p className="font-medium">Device linked</p></div>
          ) : (
            <>
              {canScan && <Button size="lg" className="w-full" onClick={() => void scan()} loading={busy}><ScanLine /> Scan QR code</Button>}
              <form onSubmit={(e) => { e.preventDefault(); void redeem(manual); }} className="space-y-3">
                <Field label={canScan ? 'Or paste the pairing link' : 'Paste the pairing link'} htmlFor="code" hint="Camera scanning is available in the Android app and in Chrome/Edge on Android.">
                  <Input id="code" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="quickdrop://pair?t=…" autoComplete="off" />
                </Field>
                <Button type="submit" variant="secondary" className="w-full" disabled={!manual.trim()} loading={busy && !canScan}>Link this device</Button>
              </form>
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
