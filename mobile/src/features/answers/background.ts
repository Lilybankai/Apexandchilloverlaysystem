/** The website and anything else without alerts: nothing to answer. See background.native.ts. */
import type { Command } from '@/lib/companion';

export function start(_fromEntry = false) {}
export async function prepare(): Promise<boolean> { return false; }
export async function flush(): Promise<void> {}
export async function tidy(_commands?: Command[]): Promise<void> {}
export function onAnswered(_f: () => void) { return () => {}; }
