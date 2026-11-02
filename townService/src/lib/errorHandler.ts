import Express from 'express';
import { ValidateError } from 'tsoa';
import { logError } from '../Utils';
import InvalidParametersError from './InvalidParametersError';

/**
 * Express error middleware that maps thrown errors onto the status codes the routes document:
 * - tsoa `ValidateError` (a malformed request body) -> 422
 * - `InvalidParametersError` (a bad password, town ID or value) -> 400, as every
 *   `@Response<InvalidParametersError>(400, ...)` on the controller promises. Without this
 *   case these errors fell through to the handler below and returned 500.
 * - anything else -> 500, logged, with no details sent to the client
 *
 * Lives outside `Server.ts` because importing that module starts a listening server.
 */
export default function errorHandler(
  err: unknown,
  _req: Express.Request,
  res: Express.Response,
  next: Express.NextFunction,
): Express.Response | void {
  if (err instanceof ValidateError) {
    return res.status(422).json({
      message: 'Validation Failed',
      details: err?.fields,
    });
  }
  if (err instanceof InvalidParametersError) {
    return res.status(400).json({
      message: err.message,
    });
  }
  if (err instanceof Error) {
    logError(err);
    return res.status(500).json({
      message: 'Internal Server Error',
    });
  }

  return next();
}
