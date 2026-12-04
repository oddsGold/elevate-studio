import "server-only";
import { sendEmail } from "@/server/mail";

export async function sendAdminPasswordResetEmail(email: string, url: string) {
  await sendEmail({
    to: email,
    subject: "Reset your ElevateStudio admin password",
    text: `Use the link below to choose a new password for the ElevateStudio admin panel.\n\nReset password: ${url}\n\nThe link expires in 1 hour. Your authenticator code will still be required. If you didn't request it, ignore this email.`,
    html: `<p>Use the button below to choose a new password for the ElevateStudio admin panel.</p>
<p><a href="${url}" style="display:inline-block;padding:10px 18px;background:#171717;color:#ffffff;border-radius:6px;text-decoration:none">Reset password</a></p>
<p style="color:#6b7280;font-size:13px">The link expires in 1 hour. Your authenticator code will still be required. If you didn't request it, ignore this email.</p>`,
  });
}
