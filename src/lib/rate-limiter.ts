export async function withRateLimit<T>(
  delayMs: number,
  thunk: () => Promise<T>,
): Promise<T> {
  await Bun.sleep(delayMs);
  return thunk();
}

export function createRateLimiter(delayMs: number) {
  let nextSlot = Date.now();
  return <T>(thunk: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    nextSlot = Math.max(nextSlot, now) + delayMs;
    const waitMs = nextSlot - delayMs - now;
    return Bun.sleep(waitMs).then(thunk);
  };
}
