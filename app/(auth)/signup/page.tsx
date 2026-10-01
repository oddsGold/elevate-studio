import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { captchaSiteKey, enabledSocialProviders } from "@/server/auth";
import { getSession } from "@/server/session";
import { AuthForm } from "@/shared/components/shared";
import { safeCallbackUrl } from "@/shared/lib/callback-url";

export const metadata: Metadata = { title: "Create account" };

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const { callbackUrl } = await searchParams;
  const target = safeCallbackUrl(callbackUrl);

  if (await getSession()) redirect(target);

  return (
    <AuthForm
      mode="signup"
      callbackUrl={target}
      providers={enabledSocialProviders}
      captchaSiteKey={captchaSiteKey}
    />
  );
}
