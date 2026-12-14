import { useEffect, useState } from 'react';
import type { OutboxJob } from '@/lib/db';
import { observeOutbox } from '@/services/outbox';

export function useOutbox(): OutboxJob[] {
  const [jobs, setJobs] = useState<OutboxJob[]>([]);
  useEffect(() => observeOutbox(setJobs), []);
  return jobs;
}
