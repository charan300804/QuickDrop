import { Archive, File, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Presentation } from 'lucide-react';
import { fileKind } from '@/lib/fileTypes';
import { cn } from '@/lib/utils';

const STYLE = {
  image: ['bg-sky-500/15 text-sky-600 dark:text-sky-400', FileImage],
  pdf: ['bg-rose-500/15 text-rose-600 dark:text-rose-400', FileText],
  text: ['bg-slate-500/15 text-slate-600 dark:text-slate-300', FileText],
  document: ['bg-blue-500/15 text-blue-600 dark:text-blue-400', FileText],
  spreadsheet: ['bg-emerald-500/15 text-emerald-600 dark:text-emerald-400', FileSpreadsheet],
  presentation: ['bg-orange-500/15 text-orange-600 dark:text-orange-400', Presentation],
  archive: ['bg-amber-500/15 text-amber-600 dark:text-amber-400', Archive],
  audio: ['bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400', FileAudio],
  video: ['bg-violet-500/15 text-violet-600 dark:text-violet-400', FileVideo],
  other: ['bg-muted text-muted-foreground', File],
} as const;

export function FileIcon({ mime, className }: { mime: string | null | undefined; className?: string }) {
  const [tone, Icon] = STYLE[fileKind(mime)];
  return (
    <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', tone, className)}>
      <Icon className="size-5" />
    </span>
  );
}
