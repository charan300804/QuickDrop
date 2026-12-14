import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';

/** Shown when the build has no Supabase configuration (instead of failing silently). */
export function SetupRequired() {
  return (
    <div className="grid min-h-full place-items-center p-6">
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle>QuickDrop is not connected to a backend yet</CardTitle>
          <CardDescription>
            This build was created without Supabase settings. Copy <code>.env.example</code> to <code>.env</code>, set
            <code> VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then rebuild. See README → “Backend setup”.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          The service-role key must never be placed in the frontend configuration.
        </CardContent>
      </Card>
    </div>
  );
}
