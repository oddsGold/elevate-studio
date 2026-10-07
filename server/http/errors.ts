import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message = "Bad request", details?: Record<string, unknown>) =>
  new ApiError(400, message, details);
export const unauthorized = () => new ApiError(401, "Unauthorized");
export const forbidden = () => new ApiError(403, "Forbidden");
export const paymentRequired = (message = "Payment required", details?: Record<string, unknown>) =>
  new ApiError(402, message, details);
export const notFound = (what = "Resource") => new ApiError(404, `${what} not found`);
export const conflict = (message = "Conflict", details?: Record<string, unknown>) =>
  new ApiError(409, message, details);
export const unprocessable = (message = "Unprocessable", details?: Record<string, unknown>) =>
  new ApiError(422, message, details);
export const payloadTooLarge = (message = "Payload too large", details?: Record<string, unknown>) =>
  new ApiError(413, message, details);

export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message, ...err.details }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Invalid request",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  console.error("Unhandled API error:", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
