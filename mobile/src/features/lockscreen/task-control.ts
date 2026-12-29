/** Only Android needs waking to redraw the card; Apple updates an iPhone's itself. */
export async function wakeOnPush(_on: boolean): Promise<void> {}
