import crypto from 'node:crypto';
import fs from 'node:fs';

const LOCK_STALE_MS = 30_000;
const LOCK_RETRIES = 50;
const LOCK_RETRY_MS = 10;

function lockOwnerAlive(lockPath: string): boolean | undefined {
  try {
    const pid = Number(fs.readFileSync(lockPath, 'utf-8').split(/\s+/, 1)[0]);
    if (!Number.isInteger(pid) || pid <= 0) return undefined;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error: any) {
      return error?.code === 'ESRCH' ? false : true;
    }
  } catch {
    return undefined;
  }
}

export function withFileLock<T>(lockPath: string, busyMessage: string, operation: () => T): T {
  let descriptor: number | undefined;
  const token = `${process.pid} ${crypto.randomUUID()} ${new Date().toISOString()}\n`;
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));

  for (let attempt = 0; attempt < LOCK_RETRIES; attempt += 1) {
    try {
      descriptor = fs.openSync(lockPath, 'wx');
      break;
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      try {
        const ownerAlive = lockOwnerAlive(lockPath);
        const oldAndUnowned = Date.now() - fs.statSync(lockPath).mtimeMs > LOCK_STALE_MS
          && ownerAlive !== true;
        if (ownerAlive === false || oldAndUnowned) {
          fs.rmSync(lockPath, { force: true });
          continue;
        }
      } catch { /* another process may have released the lock */ }
      Atomics.wait(waitBuffer, 0, 0, LOCK_RETRY_MS);
    }
  }

  if (descriptor === undefined) throw new Error(busyMessage);

  let tokenWritten = false;
  try {
    fs.writeFileSync(descriptor, token, 'utf-8');
    tokenWritten = true;
    return operation();
  } finally {
    try { fs.closeSync(descriptor); } catch { /* best effort */ }
    try {
      if (!tokenWritten || fs.readFileSync(lockPath, 'utf-8') === token) {
        fs.rmSync(lockPath, { force: true });
      }
    } catch { /* a stale-lock recovery may already have removed it */ }
  }
}
