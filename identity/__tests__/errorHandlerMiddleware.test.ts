import { Request, Response } from "express";
import { ApiError } from "../src/serverUtils/apiError.js";
import { errorHandlerMiddleware } from "../src/serverUtils/errorHandlerMiddleware.js";

jest.mock("../src/logger.js", () => ({ error: jest.fn() }));

const mockResponse = () => {
  const res = {} as Response;
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

// Shaped like the http-errors that express.json() raises
const httpError = (status: number, expose: boolean): Error =>
  Object.assign(new SyntaxError("Unexpected token in JSON: {secret"), { status, statusCode: status, expose });

describe("errorHandlerMiddleware", () => {
  it("returns the status and message of an ApiError", () => {
    const res = mockResponse();
    errorHandlerMiddleware(new ApiError("Missing address", "400_BAD_REQUEST"), {} as Request, res, undefined);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "Missing address", code: 400 });
  });

  it.each([
    [400, "Bad Request"],
    [413, "Payload Too Large"],
    [415, "Unsupported Media Type"],
  ])("returns %s for an exposed client error without echoing its message", (status, error) => {
    const res = mockResponse();
    errorHandlerMiddleware(httpError(status, true), {} as Request, res, undefined);

    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith({ error, code: status });
  });

  it.each([
    ["a plain error", new Error("boom")],
    ["an unexposed error", httpError(400, false)],
    ["an exposed server error", httpError(503, true)],
  ])("returns 500 for %s", (_name, err) => {
    const res = mockResponse();
    errorHandlerMiddleware(err, {} as Request, res, undefined);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: expect.stringMatching(/^Unexpected server error \(ID: \S+\)$/),
      code: 500,
    });
  });
});
