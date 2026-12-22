// A swap is only possible before the roster's capture window opens.
export function swapEligible(captureStart, now = Date.now()) {
  const start = Date.parse(captureStart);
  return Number.isFinite(start) && start > now;
}
