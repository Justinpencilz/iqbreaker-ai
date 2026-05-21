import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STATE_FILE = path.join(ROOT, '.sessions.json');

interface SessionRecord {
  pair: string;
  startedAt: string;
}

function readRecords(): SessionRecord[] {
  try {
    if (!fs.existsSync(STATE_FILE)) return [];
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as SessionRecord[];
  } catch {
    return [];
  }
}

function writeRecords(records: SessionRecord[]): void {
  if (records.length === 0) {
    if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
  } else {
    fs.writeFileSync(STATE_FILE, JSON.stringify(records, null, 2));
  }
}

export function saveSession(pair: string): void {
  const records = readRecords().filter(r => r.pair !== pair);
  records.push({ pair, startedAt: new Date().toISOString() });
  writeRecords(records);
}

export function clearSession(pair: string): void {
  writeRecords(readRecords().filter(r => r.pair !== pair));
}

export function loadState(): SessionRecord[] {
  return readRecords();
}

export function clearState(): void {
  writeRecords([]);
}
