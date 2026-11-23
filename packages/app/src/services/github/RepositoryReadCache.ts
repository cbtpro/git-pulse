type Result = { data: unknown; hasNext: boolean };
const cached = new Map<
  string,
  { result: Result; expires: number; size: number }
>();
const pending = new Map<
  string,
  { controller: AbortController; promise: Promise<Result>; users: number }
>();
let generation = 0;
let bytes = 0;
export function clearRepositoryReads() {
  generation++;
  cached.clear();
  bytes = 0;
  // Existing readers may finish; new readers must not join pre-refresh work.
  pending.clear();
}
export function isRepositoryRead(path: string) {
  return /^\/repos\/[^/]+\/[^/]+\/(contents(?:\/|\?)|readme(?:\?|$)|branches(?:\?|$)|git\/trees\/|commits(?:\/|\?|$))/.test(
    path,
  );
}
export function repositoryRead<T>(
  key: string,
  signal: AbortSignal,
  load: (signal: AbortSignal) => Promise<{ data: T; hasNext: boolean }>,
): Promise<{ data: T; hasNext: boolean }> {
  signal.throwIfAborted();
  const hit = cached.get(key);
  if (hit && hit.expires > Date.now())
    return Promise.resolve(hit.result as { data: T; hasNext: boolean });
  if (hit) {
    bytes -= hit.size;
    cached.delete(key);
  }
  let request = pending.get(key);
  if (!request || request.controller.signal.aborted) {
    const controller = new AbortController();
    const started = generation;
    request = {
      controller,
      users: 0,
      promise: Promise.resolve().then(() => load(controller.signal)),
    };
    const entry = request;
    entry.promise = entry.promise
      .then((result) => {
        if (started === generation && !controller.signal.aborted) {
          const size = JSON.stringify(result).length * 2;
          if (size <= 4_000_000) {
            while (
              cached.size &&
              (cached.size >= 80 || bytes + size > 12_000_000)
            ) {
              const oldest = cached.keys().next().value!;
              bytes -= cached.get(oldest)!.size;
              cached.delete(oldest);
            }
            cached.set(key, { result, expires: Date.now() + 45_000, size });
            bytes += size;
          }
        }
        return result;
      })
      .finally(() => {
        if (pending.get(key) === entry) pending.delete(key);
      });
    pending.set(key, entry);
  }
  const entry = request;
  entry.users++;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return false;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (--entry.users === 0) entry.controller.abort();
      return true;
    };
    const abort = () => {
      if (finish()) reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    entry.promise.then(
      (value) => {
        if (finish()) resolve(value as { data: T; hasNext: boolean });
      },
      (error) => {
        if (finish()) reject(error);
      },
    );
  });
}
