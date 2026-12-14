export const MAX_TIMER_DELAY = 2_147_483_647

/** Timers with an integer millisecond contract must not overflow native timers. */
export function isTimerDelay(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIMER_DELAY
}
