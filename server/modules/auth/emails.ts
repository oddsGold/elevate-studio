import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { sendEmail } from "@/server/mail";

export function layout(intro: string, action: { label: string; url: string }, footer: string) {
  return {
    text: `${intro}\n\n${action.label}: ${action.url}\n\n${footer}`,
    html: `<p>${intro}</p>
<p><a href="${action.url}" style="display:inline-block;padding:10px 18px;background:#171717;color:#ffffff;border-radius:6px;text-decoration:none">${action.label}</a></p>
<p style="color:#6b7280;font-size:13px">${footer}</p>`,
  };
}

export async function sendMagicLinkEmail(email: string, url: string) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });

  if (!user) {
    await sendEmail({
      to: email,
      subject: "Sign in to ElevateStudio",
      ...layout(
        "Someone asked for a sign-in link for this email, but there is no ElevateStudio account with this address yet.",
        { label: "Create an account", url: new URL("/signup", env.BETTER_AUTH_URL).toString() },
        "If you didn't request it, ignore this email.",
      ),
    });
    return;
  }

  await sendEmail({
    to: email,
    subject: "Sign in to ElevateStudio",
    ...layout(
      "Use the button below to sign in to ElevateStudio.",
      { label: "Sign in", url },
      "The link expires in 15 minutes. If you didn't request it, ignore this email.",
    ),
  });
}

export async function sendVerificationEmail(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: "Confirm your email for ElevateStudio",
    ...layout(
      "Confirm your email address to finish creating your ElevateStudio account.",
      { label: "Confirm email", url },
      "The link expires in 24 hours. If you didn't create an account, ignore this email.",
    ),
  });
}

export async function sendPasswordResetEmail(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: "Reset your ElevateStudio password",
    ...layout(
      "Use the button below to choose a new password for your ElevateStudio account.",
      { label: "Reset password", url },
      "The link expires in 1 hour. If you didn't request it, ignore this email — your password stays the same.",
    ),
  });
}

export async function sendEmailChangeConfirmation(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: "Confirm your new email for ElevateStudio",
    ...layout(
      "Your ElevateStudio account now uses this email address. Confirm it to keep your free access and sign in with a password.",
      { label: "Confirm email", url },
      "The link expires in 24 hours. If you didn't ask for this change, contact support.",
    ),
  });
}

export async function sendAccountDeletedNotice(email: string) {
  const intro =
    "Your ElevateStudio account was deleted, together with all your projects and files. If you had a subscription, it was cancelled.";
  const footer = "If you think this is a mistake, contact support.";
  await sendEmail({
    to: email,
    subject: "Your ElevateStudio account was deleted",
    text: `${intro}\n\n${footer}`,
    html: `<p>${intro}</p>
<p style="color:#6b7280;font-size:13px">${footer}</p>`,
  });
}

export async function sendEmailChangedNotice(email: string, newEmail: string) {
  const intro = `The email address of your ElevateStudio account was changed to ${newEmail}. Use the new address to sign in from now on.`;
  const footer = "If you didn't ask for this change, contact support right away.";
  await sendEmail({
    to: email,
    subject: "Your ElevateStudio email was changed",
    text: `${intro}\n\n${footer}`,
    html: `<p>${intro}</p>
<p style="color:#6b7280;font-size:13px">${footer}</p>`,
  });
}
