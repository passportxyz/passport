import { STATUS_CODES } from "http";
import { Request, Response } from "express";
import { ApiError } from "./apiError.js";
import * as logger from "../logger.js";
// Middleware to handle errors
// Must define 4 params for express to recognize this as an error handler
export const errorHandlerMiddleware = (err: Error, _req: Request, res: Response, _next: unknown) => {
  // If we have an API Error, use the provided code and message
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.statusCode,
    });
  }

  // Client errors raised before the handler runs (e.g. express.json() rejecting a malformed or
  // oversized body) carry their own 4xx status. The message may echo the body, so it is not returned.
  const clientErrorStatus = getClientErrorStatus(err);
  if (clientErrorStatus) {
    return res.status(clientErrorStatus).json({
      error: STATUS_CODES[clientErrorStatus],
      code: clientErrorStatus,
    });
  }

  // Otherwise, format error messages for unexpected errors
  // - Server will log just the error name and backtrace (no error message)
  // - Client will get a generic error message with additional details under `details`
  // - Both include a random ID that can be used to tie the error to the trace if a
  //   user reaches out with issues
  const randomID = Math.random().toString(36).substring(2, 8);

  logger.error("Unexpected error:", formatSystemMessage(err, randomID));

  return res.status(500).json(formatUserResponse(err, randomID));
};

// body-parser raises http-errors, which set `expose` for client errors
const getClientErrorStatus = (err: Error): number | undefined => {
  const { status, expose } = err as Error & { status?: unknown; expose?: unknown };
  if (expose === true && typeof status === "number" && status >= 400 && status < 500) {
    return status;
  }
  return undefined;
};

const formatSystemMessage = (exception: Error, randomID: string): string =>
  // Drop the message (and first line of stack, which is just the message) as it may contain PII
  `${exception.name} ${exception.stack.replace(/^.*\n *(?=at)/m, "")} (ID: ${randomID})`;

const formatUserResponse = (exception: Error, randomID: string) => ({
  error: `Unexpected server error (ID: ${randomID})`,
  code: 500,
});
