import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe('service-role credentials', () => {
  it('are never referenced by the frontend source', () => {
    const offenders = walk('src').filter((f) => /SERVICE_ROLE|service_role/i.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('are not present in the built bundle', () => {
    let files: string[] = [];
    try {
      files = walk('dist').filter((f) => /\.(js|mjs|html)$/.test(f));
    } catch {
      return; // not built yet
    }
    const offenders = files.filter((f) => /SERVICE_ROLE|service_role/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('example env file contains no real keys', () => {
    const env = readFileSync('.env.example', 'utf8');
    expect(env).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/); // no JWTs
  });
});
