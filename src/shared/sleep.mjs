/** @type {(ms: number) => Promise<void>} */
const realSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** @type {(ms: number) => Promise<void>} */
let sleepImpl = realSleep;

/**
 * Wait `ms` milliseconds. Production uses setTimeout; tests inject a no-op
 * with `setSleep` so they never wait on real timers.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return sleepImpl(ms);
}

/**
 * Replace the sleep implementation for tests.
 *
 * @param {(ms: number) => Promise<void>} impl
 * @returns {void}
 */
export function setSleep(impl) {
  sleepImpl = impl;
}
