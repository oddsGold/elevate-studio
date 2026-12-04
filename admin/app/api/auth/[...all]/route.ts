import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@admin/server/auth";

export const { GET, POST } = toNextJsHandler(auth);
