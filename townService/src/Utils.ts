/**
 * This function exists solely to help satisfy the linter + typechecker when it looks over the
 * stubbed (not yet implemented by you) functions. Remove calls to it as you go.
 *
 * @param _args
 */
// eslint-disable-next-line
export function removeThisFunctionCallWhenYouImplementThis(_args1?: any, _args2?: any): Error {
  return new Error('Unimplemented');
}

/**
 * Logs a chat-routing debug line, but only when the CHAT_DEBUG environment variable is "true".
 * Checked on every call so it can be toggled via townService/.env or the shell without code changes.
 *
 * @param message the line to log; it is prefixed with [chat]
 */
export function logChatDebug(message: string): void {
  if (process.env.CHAT_DEBUG === 'true') {
    // eslint-disable-next-line no-console
    console.log(`[chat] ${message}`);
  }
}

// eslint-disable-next-line
export function logError(err: any): void {
  // eslint-disable-next-line no-console
  console.trace(err);
}
