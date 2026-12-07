/**
 * Runs at most `limit` tasks at once; the rest wait in order. Used to keep heavy media work
 * (ffmpeg + multipart uploads) within the memory of small hosts such as Render's free plan.
 */
export function createLimiter(limit) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= limit || !waiting.length) return;
    active++;
    waiting.shift()();
  };
  return async function run(task) {
    await new Promise((resolve) => { waiting.push(resolve); next(); });
    try {
      return await task();
    } finally {
      active--;
      next();
    }
  };
}
