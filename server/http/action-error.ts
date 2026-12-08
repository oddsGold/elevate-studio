import { ZodError } from "zod";
import { ApiError } from "./errors";

export function actionErrorMessage(err: unknown) {
  if (err instanceof ApiError) return err.message;
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Invalid input";
  console.error("Unhandled action error:", err);
  return "Something went wrong. Please try again.";
}

export function actionErrorCode(err: unknown) {
  const code = err instanceof ApiError ? err.details?.code : undefined;
  return typeof code === "string" ? code : undefined;
}
