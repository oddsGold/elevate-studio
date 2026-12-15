import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { captchaSiteKey, enabledSocialProviders } from "@/server/auth";
import { getSession } from "@/server/session";
import { AuthForm } from "@/shared/components/shared";
import { authErrorMessage } from "@/shared/lib/auth-messages";
import { safeCallbackUrl } from "@/shared/lib/callback-url";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { callbackUrl, error, reset, confirmed } = await searchParams;
  const target = safeCallbackUrl(callbackUrl);

  if (await getSession()) redirect(target);

  const initialNotice =
    typeof error === "string"
      ? { kind: "error" as const, text: authErrorMessage(error) }
      : reset
        ? { kind: "info" as const, text: "Password updated. Sign in with your new password." }
        : confirmed
          ? { kind: "info" as const, text: "Email confirmed. Sign in to continue." }
          : null;

  return (
    <AuthForm
      mode="login"
      callbackUrl={target}
      providers={enabledSocialProviders}
      captchaSiteKey={captchaSiteKey}
      initialNotice={initialNotice}
    />
  );
}
