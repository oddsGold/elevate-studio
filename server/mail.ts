import "server-only";
import { env } from "@/server/env";

export type Email = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export async function sendEmail(email: Email) {
  if (env.RESEND_API_KEY) {
    await sendWithResend(env.RESEND_API_KEY, email);
    return;
  }

  if (env.NODE_ENV === "production") {
    throw new Error("RESEND_API_KEY is not set");
  }

  console.info(`[mail] to=${email.to} subject="${email.subject}"\n${email.text}`);
}

async function sendWithResend(apiKey: string, email: Email) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
    }),
  });

  if (!response.ok) {
    throw new Error(`Resend responded with ${response.status}: ${await response.text()}`);
  }
}
