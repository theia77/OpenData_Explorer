/**
 * An error message that can be sent on. The database's own messages quote cells and whole lines of the file, so only
 * the kind of error is kept; what the program wrote before it stays.
 */
export function safeMessage(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  const engine = /\b([A-Z][A-Za-z]*(?: (?:of )?[A-Z][a-z]+)?) Error\b/.exec(message);
  const safe = engine ? `${message.slice(0, engine.index)}The database reported a ${engine[1].toLowerCase()} error.` : message;
  return safe.slice(0, 2000);
}
