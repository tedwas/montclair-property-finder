import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { rentCastSnapshot } from '../src/rentcast.js';

const output = process.argv[2];
try {
  if (!output) throw new Error('Supply an output path for the private snapshot.');
  await mkdir(dirname(output), { recursive: true });
  const snapshot = await rentCastSnapshot({ apiKey: process.env.RENTCAST_API_KEY });
  const temporary = output + '.' + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { mode: 0o600 });
    await rename(temporary, output);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(JSON.stringify({
    checkedAt: snapshot.checkedAt,
    sales: snapshot.rows.filter(row => row.intent === 'buy').length,
    rentals: snapshot.rows.filter(row => row.intent === 'rent').length,
    coverage: snapshot.coverage
  }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
