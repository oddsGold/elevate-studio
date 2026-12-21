"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import ReasonField from "@admin/components/common/ReasonField";
import InputField from "@admin/components/form/InputField";
import Alert from "@admin/components/ui/alert/Alert";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";
import {
  blockAction,
  changeEmailAction,
  deleteAccountAction,
  sendPasswordResetAction,
  signOutEverywhereAction,
  unblockAction,
  verifyEmailAction,
} from "@admin/app/actions/account";

export type AccountPermissions = {
  ownerOnly: boolean;
  verifyEmail: boolean;
  changeEmail: boolean;
  passwordReset: boolean;
  signOut: boolean;
  block: boolean;
  delete: boolean;
};

type Confirm = "verify" | "reset" | "signOut" | "unblock";

const today = () => new Date().toISOString().slice(0, 10);

function devicesText(count: number) {
  return count === 1 ? "1 device" : `${count} devices`;
}

export default function AccountActions({
  userId,
  email,
  emailVerified,
  admin,
  blocked,
  sessions,
  paysForSubscription,
  can,
}: {
  userId: string;
  email: string;
  emailVerified: boolean;
  admin: boolean;
  blocked: boolean;
  sessions: number;
  paysForSubscription: boolean;
  can: AccountPermissions;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [changing, setChanging] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [typedEmail, setTypedEmail] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const closeForms = () => {
    setChanging(false);
    setBlocking(false);
    setDeleting(false);
    setTypedEmail("");
    setNewEmail("");
    setUntil("");
    setReason("");
    setFormError(null);
  };

  const done = (message: string) => {
    setError(null);
    setNotice(message);
    router.refresh();
  };

  const runConfirm = (kind: Confirm, text: string) => {
    setConfirm(null);
    setError(null);
    setNotice(null);
    startTransition(async () => {
      if (kind === "verify") {
        const result = await verifyEmailAction(userId, text);
        if (!result.ok) return setError(result.error);
        done("The email was marked as verified.");
      } else if (kind === "reset") {
        const result = await sendPasswordResetAction(userId, text);
        if (!result.ok) return setError(result.error);
        done(`A password reset email was sent to ${email}. The link works for 1 hour.`);
      } else if (kind === "signOut") {
        const result = await signOutEverywhereAction(userId, text);
        if (!result.ok) return setError(result.error);
        done(
          `Signed out of ${devicesText(result.data.sessions)}. Pages already open may keep working for up to 5 minutes.`,
        );
      } else {
        const result = await unblockAction(userId, text);
        if (!result.ok) return setError(result.error);
        done("The account was unblocked. The user can sign in again.");
      }
    });
  };

  const changeEmail = () => {
    setFormError(null);
    startTransition(async () => {
      const result = await changeEmailAction(userId, newEmail, reason);
      if (!result.ok) return setFormError(result.error);
      const moved = result.data.accessMoved ? " Free access moved to the new email." : "";
      const address = newEmail.trim().toLowerCase();
      closeForms();
      done(
        `The email was changed to ${address} and the user was signed out of ${devicesText(result.data.sessions)}. A confirmation link went to the new address and a notice to the old one.${moved}`,
      );
    });
  };

  const block = () => {
    setFormError(null);
    startTransition(async () => {
      const result = await blockAction(userId, { until: until || null }, reason);
      if (!result.ok) return setFormError(result.error);
      closeForms();
      const paid = result.data.paidSubscription
        ? " Their paid subscription keeps charging until it is cancelled."
        : "";
      done(
        `The account was blocked and signed out of ${devicesText(result.data.sessions)}.${paid}`,
      );
    });
  };

  const deleteAccount = () => {
    setFormError(null);
    startTransition(async () => {
      const result = await deleteAccountAction(userId, { email: typedEmail }, reason);
      if (!result.ok) return setFormError(result.error);
      closeForms();
      router.replace("/users?deleted=1");
    });
  };

  const confirmTexts: Record<
    Confirm,
    { title: string; description: string; button: string; action: keyof typeof AUDIT_ACTIONS }
  > = {
    verify: {
      title: "Mark the email as verified?",
      description: `${email} is treated as confirmed without the link. Do this only if you checked that the address belongs to the user.`,
      button: "Mark as verified",
      action: "account.verifyEmail",
    },
    reset: {
      title: "Send a password reset email?",
      description: `${email} gets the same link as with “Forgot password”. It works for 1 hour and signs the user out everywhere once the new password is set.`,
      button: "Send email",
      action: "account.passwordReset",
    },
    signOut: {
      title: "Sign the user out everywhere?",
      description: `${email} is signed out of ${devicesText(sessions)}. Pages already open may keep working for up to 5 minutes.`,
      button: "Sign out",
      action: "account.signOut",
    },
    unblock: {
      title: "Unblock the account?",
      description: `${email} can sign in and work again right away.`,
      button: "Unblock",
      action: "account.unblock",
    },
  };

  const current = confirm ? confirmTexts[confirm] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {can.verifyEmail && !emailVerified && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setConfirm("verify")}
          >
            Mark email as verified
          </Button>
        )}
        {can.changeEmail && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setChanging(true)}
          >
            Change email
          </Button>
        )}
        {can.passwordReset && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setConfirm("reset")}
          >
            Send password reset
          </Button>
        )}
        {can.signOut && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending || sessions === 0}
            onClick={() => setConfirm("signOut")}
          >
            Sign out everywhere
          </Button>
        )}
        {can.block && !admin && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setBlocking(true)}
          >
            {blocked ? "Change block" : "Block"}
          </Button>
        )}
        {can.block && blocked && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setConfirm("unblock")}
          >
            Unblock
          </Button>
        )}
        {can.delete && !admin && (
          <Button
            size="sm"
            variant="outline"
            className="text-error-600 dark:text-error-500"
            disabled={isPending}
            onClick={() => setDeleting(true)}
          >
            Delete account
          </Button>
        )}
      </div>
      {can.ownerOnly && (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Only an owner can change the email, password or sessions of an admin.
        </p>
      )}
      <FormError message={error} />
      {notice && (
        <p className="border-success-500 bg-success-50 text-success-600 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-500 rounded-lg border px-4 py-3 text-sm">
          {notice}
        </p>
      )}

      <ConfirmDialog
        open={Boolean(current)}
        title={current?.title ?? ""}
        description={current?.description ?? ""}
        confirmText={current?.button ?? ""}
        reason={current ? AUDIT_ACTIONS[current.action].reason : "none"}
        onConfirm={(text) => confirm && runConfirm(confirm, text)}
        onCancel={() => setConfirm(null)}
      />

      <Modal isOpen={changing} onClose={closeForms} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            changeEmail();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">Change email</h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            The user is signed out everywhere and signs in with the new address from now on. It
            stays unverified until they open the link we send there; the old address gets a notice.
          </p>
          <div className="mt-6 space-y-5">
            <InputField id="account-current-email" label="Current email" value={email} disabled />
            <InputField
              id="account-new-email"
              type="email"
              label="New email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
            />
            <ReasonField
              id="account-email-reason"
              rule={AUDIT_ACTIONS["account.changeEmail"].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={formError} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={closeForms}>
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              disabled={isPending || !newEmail.trim() || !reason.trim()}
            >
              {isPending ? "Saving..." : "Change email"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={blocking} onClose={closeForms} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            block();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">
            {blocked ? "Change the block" : "Block the account"}
          </h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            {email} is signed out everywhere and can&apos;t sign in. New projects, uploads and
            processing stop right away. The user sees “This account is blocked. Contact support.” —
            the reason stays inside the admin panel.
          </p>
          <div className="mt-6 space-y-5">
            <InputField
              id="account-block-until"
              type="date"
              label="Until (optional — empty means no end)"
              min={today()}
              value={until}
              onChange={(event) => setUntil(event.target.value)}
            />
            {paysForSubscription && (
              <Alert
                variant="warning"
                title="Paid subscription"
                message="This user pays for a subscription. Blocking doesn't cancel it — it keeps charging until it is cancelled."
              />
            )}
            <ReasonField
              id="account-block-reason"
              rule={AUDIT_ACTIONS["account.block"].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={formError} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={closeForms}>
              Cancel
            </Button>
            <Button size="sm" type="submit" disabled={isPending || !reason.trim()}>
              {isPending ? "Saving..." : blocked ? "Change block" : "Block"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={deleting} onClose={closeForms} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            deleteAccount();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">
            Delete the account
          </h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            {email} is signed out everywhere, then the account, its projects and all files in
            storage are deleted for good. The user gets an email that the account was deleted.
          </p>
          <div className="mt-6 space-y-5">
            <Alert
              variant="error"
              title="This can't be undone"
              message="Projects, uploads, proxies and project files can't be restored afterwards."
            />
            {paysForSubscription && (
              <Alert
                variant="warning"
                title="Paid subscription"
                message="The subscription is cancelled in Whop right away. Nothing is refunded — refund a payment in Payments first if needed."
              />
            )}
            <Alert
              variant="info"
              title="Whop keeps its records"
              message="Payments and the buyer stay in Whop for accounting. The used trial stays on record, so the same card can't start a new one."
            />
            <InputField
              id="account-delete-email"
              type="email"
              label={`Type ${email} to confirm`}
              value={typedEmail}
              onChange={(event) => setTypedEmail(event.target.value)}
            />
            <ReasonField
              id="account-delete-reason"
              rule={AUDIT_ACTIONS["account.delete"].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={formError} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={closeForms}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              type="submit"
              disabled={isPending || typedEmail.trim().toLowerCase() !== email || !reason.trim()}
            >
              {isPending ? "Deleting..." : "Delete account"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
