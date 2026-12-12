// Use the public key pin recorded separately in the lab, never one from the file.
import { readFile } from 'node:fs/promises';
import '../../site/poc/send-lab/bytes.js';
import '../../site/poc/send-lab/receipt.js';

try {
  const [path, pin] = process.argv.slice(2);
  if (process.argv.length !== 4 || !path || !pin) throw new Error();
  const data = JSON.parse(await readFile(path, 'utf8'));
  if (!await globalThis.SendReceipt.verify(data, pin)) throw new Error();
  console.log('PASS simulated export integrity', JSON.stringify({
    events: data.events.length, plans: data.plans.length,
    requests: data.requests.length, reports: data.reports.length
  }));
} catch {
  console.error('FAIL simulated export integrity');
  process.exitCode = 1;
}
