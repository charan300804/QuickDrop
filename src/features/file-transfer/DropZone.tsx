import { Camera, FolderOpen, UploadCloud } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { adapters, isAndroid } from '@/adapters';
import { Button } from '@/components/ui/button';
import { ACCEPT_ATTRIBUTE } from '@/lib/fileTypes';
import { cn, formatBytes } from '@/lib/utils';
import { useSendFiles } from './useSendFiles';

/** Drag-and-drop (desktop/web) plus native file picker and camera (Android). */
export function DropZone({ compact }: { compact?: boolean }) {
  const { send, maxFileBytes } = useSendFiles();
  const [over, setOver] = useState(false);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void send(Array.from(e.dataTransfer.files));
  };
  const pick = async (capture = false) => {
    const files = await adapters.filePicker.pickFiles({ multiple: !capture, accept: capture ? 'image/*' : ACCEPT_ATTRIBUTE, capture });
    await send(files);
  };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn('flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-colors', over ? 'border-primary bg-primary/5' : 'border-border', compact ? 'py-6' : 'py-10')}
    >
      <UploadCloud className="size-9 text-primary" />
      <div>
        <p className="font-medium">{isAndroid ? 'Choose files to send' : 'Drop files here'}</p>
        <p className="text-xs text-muted-foreground">PDF, images, Office documents, text, ZIP · up to {formatBytes(maxFileBytes)} each</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="secondary" onClick={() => void pick(false)}><FolderOpen /> Browse files</Button>
        {isAndroid && <Button variant="outline" onClick={() => void pick(true)}><Camera /> Camera</Button>}
      </div>
    </div>
  );
}
