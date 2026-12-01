import { once } from 'node:events';
import { createDeflate } from 'node:zlib';
import type { Profile } from '../src/types.ts';

// A deflate bomb: `mb` MB of zeros streamed through zlib (about 4.5 KB per MB), never held in memory whole.
export async function zeros(mb: number): Promise<Buffer> {
  const z = createDeflate({ level: 1 }), out: Buffer[] = [], chunk = Buffer.alloc(1 << 20);
  z.on('data', (b: Buffer) => out.push(b));
  for (let i = 0; i < mb; i++) if (!z.write(chunk)) await once(z, 'drain');
  z.end();
  await once(z, 'end');
  return Buffer.concat(out);
}

// A PDF written by hand: one object per stream, no xref (the extractor never reads it).
export const pdf = (...streams: [dict: string, data: Buffer][]) => Buffer.concat([Buffer.from('%PDF-1.4\n'),
  ...streams.flatMap(([dict, data], i) => [Buffer.from(`${i + 4} 0 obj\n<<${dict}/Length ${data.length}>>\nstream\n`),
    data, Buffer.from('\nendstream\nendobj\n')])]);

export function profile(over: Partial<Profile> = {}): Profile {
  return {
    id: 'p1', name: 'Camille', age: 35, group: 'Test',
    device: 'mobile', os: 'android', network: 'fast', tech: 'mid',
    vision: 'normal', dexterity: 'normal', patience: 12, patienceSec: 300,
    stress: 1, trust: 'normal', context: 'Cherche une information.', voice: 'Calme et direct.',
    goal: { kind: 'find', label: 'horaires' },
    ...over,
  };
}
