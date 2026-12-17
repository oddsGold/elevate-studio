import type { ReactNode } from "react";
import Link from "next/link";
import { USER_STATUS_LABELS } from "@/server/modules/admin-users";
import type { UserBilling, UserCard } from "@/server/modules/admin-users/card";
import ComponentCard from "@admin/components/common/ComponentCard";
import Badge from "@admin/components/ui/badge/Badge";
import AccessActions from "@admin/components/users/AccessActions";
import AccountActions, { type AccountPermissions } from "@admin/components/users/AccountActions";
import SubscriptionActions, {
  type SubscriptionPermissions,
} from "@admin/components/users/SubscriptionActions";
import { Cell, Fields, Note, SimpleTable } from "@admin/components/users/CardParts";
import {
  formatDate,
  formatDateTime,
  planName,
  signInMethodLabel,
} from "@admin/components/users/format";

const INTERVALS = { MONTH: "Monthly", YEAR: "Yearly" } as const;

function CardLine({ billing }: { billing: UserBilling }) {
  if (!billing.connected) return "—";
  if (billing.card === undefined) return "Whop didn't answer";
  if (!billing.card) return "No card on file";
  const { brand, last4, expMonth, expYear, expired } = billing.card;
  const expires = expMonth && expYear ? ` · ${String(expMonth).padStart(2, "0")}/${expYear}` : "";
  return (
    <span className="inline-flex items-center gap-2">
      <span className="capitalize">{brand}</span> •••• {last4}
      {expires}
      {expired && (
        <Badge size="sm" color="error">
          Expired
        </Badge>
      )}
    </span>
  );
}

function Subscription({ user, billing }: { user: UserCard; billing: UserBilling }) {
  const subscription = user.subscription;
  if (!subscription) return <Note>No subscription yet.</Note>;
  const items: [string, ReactNode][] = [
    ["Plan", `${planName(subscription.planId)} · ${INTERVALS[subscription.interval]}`],
    ["Status", USER_STATUS_LABELS[subscription.status]],
    [
      "Current period",
      `${formatDate(subscription.currentPeriodStart)} – ${formatDate(subscription.currentPeriodEnd)}`,
    ],
    ["Card", <CardLine key="card" billing={billing} />],
  ];
  if (subscription.trialStart || subscription.trialEnd) {
    items.push([
      "Trial",
      `${formatDate(subscription.trialStart)} – ${formatDate(subscription.trialEnd)}`,
    ]);
  }
  if (subscription.cancelAtPeriodEnd) {
    items.push(["Cancellation", `Ends on ${formatDate(subscription.currentPeriodEnd)}`]);
  }
  if (subscription.pendingPlanId) {
    const interval = subscription.pendingInterval
      ? ` · ${INTERVALS[subscription.pendingInterval]}`
      : "";
    items.push([
      "Planned change",
      `${planName(subscription.pendingPlanId)}${interval} from ${formatDate(subscription.pendingFrom)}`,
    ]);
  }
  if (subscription.pastDueSince) {
    items.push(["Payment overdue since", formatDateTime(subscription.pastDueSince)]);
  }
  if (subscription.endedAt) items.push(["Ended", formatDateTime(subscription.endedAt)]);
  if (subscription.filesDeleteAt) {
    items.push(["Files deleted on", formatDate(subscription.filesDeleteAt)]);
  }
  items.push(["Whop membership", <code key="mem">{subscription.providerSubscriptionId}</code>]);
  return <Fields items={items} />;
}

function FreeAccess({ user }: { user: UserCard }) {
  if (!user.grants.length) return <Note>No free access was given to this email.</Note>;
  return (
    <SimpleTable columns={["Plan", "From", "Until", "State", "Given by", "Note"]} empty="" compact>
      {user.grants.map((grant) => (
        <tr key={grant.id}>
          <Cell>{grantPlanLabel(grant)}</Cell>
          <Cell muted>{formatDate(grant.startsAt)}</Cell>
          <Cell muted>
            {grant.endsAt ? formatDate(new Date(grant.endsAt.getTime() - 1)) : "No end"}
          </Cell>
          <Cell>
            <Badge
              size="sm"
              color={grant.applies ? "success" : grant.state === "ACTIVE" ? "warning" : "light"}
            >
              {grant.applies
                ? "Active"
                : grant.state === "ACTIVE"
                  ? "Waits for a verified email"
                  : grant.state === "REVOKED"
                    ? "Revoked"
                    : "Ended"}
            </Badge>
          </Cell>
          <Cell muted>{grant.createdBy ?? "Command line"}</Cell>
          <Cell muted>{grant.note ?? "—"}</Cell>
        </tr>
      ))}
    </SimpleTable>
  );
}

function Trial({ user }: { user: UserCard }) {
  const { claim, linked } = user.trial;
  return (
    <div className="space-y-4">
      <Fields
        items={[
          [
            "Trial",
            !claim
              ? "Never started"
              : claim.deniedAt
                ? `Refused on ${formatDate(claim.deniedAt)} — the card or Whop account already had one`
                : `Started on ${formatDate(claim.createdAt)}`,
          ],
        ]}
      />
      {claim && (
        <SimpleTable
          compact
          columns={["Other account", "Same", "Trial", "Refused"]}
          empty="No other account used the same card or Whop account."
        >
          {linked.map((other) => (
            <tr key={other.id}>
              <Cell muted={!other.userId}>
                {other.userId ? (
                  <Link href={`/users/${other.userId}`} className="hover:text-brand-500">
                    {other.email}
                  </Link>
                ) : (
                  "Deleted account"
                )}
              </Cell>
              <Cell muted>
                {[other.sameCard && "card", other.sameWhopMember && "Whop account"]
                  .filter(Boolean)
                  .join(", ")}
              </Cell>
              <Cell muted>{formatDate(other.trialAt)}</Cell>
              <Cell muted>{other.deniedAt ? formatDate(other.deniedAt) : "—"}</Cell>
            </tr>
          ))}
        </SimpleTable>
      )}
    </div>
  );
}

function Account({ user }: { user: UserCard }) {
  const block = user.block;
  const items: [string, ReactNode][] = [
    [
      "State",
      block ? (
        <Badge key="state" size="sm" color="error">
          {block.until
            ? `Blocked until ${formatDate(new Date(block.until.getTime() - 1))}`
            : "Blocked"}
        </Badge>
      ) : (
        "Can sign in"
      ),
    ],
    ["Signed in on", user.sessions.length === 1 ? "1 device" : `${user.sessions.length} devices`],
  ];
  if (block) {
    items.push(
      ["Blocked on", formatDateTime(block.at)],
      ["Blocked by", block.by ?? "Superadmin"],
      ["Reason", block.reason ?? "—"],
    );
  }
  if (user.admin)
    items.push(["Blocking", "Admins can't be blocked. Remove them from the admins first."]);
  return <Fields items={items} />;
}

const PAYING_STATUSES = ["TRIALING", "ACTIVE", "PAST_DUE"];

function grantPlanLabel(grant: UserCard["grants"][number]) {
  return grant.unlimited ? "Unlimited" : planName(grant.planId);
}

export default function OverviewTab({
  user,
  billing,
  canManageAccess,
  account,
  subscriptionActions,
}: {
  user: UserCard;
  billing: UserBilling;
  canManageAccess: boolean;
  account: AccountPermissions;
  subscriptionActions: SubscriptionPermissions;
}) {
  const activeGrant = user.grants.find((grant) => grant.state === "ACTIVE");
  const paysForSubscription = PAYING_STATUSES.includes(user.subscription?.status ?? "");
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <ComponentCard title="Profile">
        <Fields
          items={[
            ["Email", user.email],
            ["Email verified", user.emailVerified ? "Yes" : "No"],
            ["Name", user.name || "—"],
            ["Signs in with", user.signInMethods.map(signInMethodLabel).join(", ") || "—"],
            ["Signed up", formatDateTime(user.createdAt)],
            ["Last sign-in", formatDateTime(user.lastSignInAt)],
            ["Last active", formatDate(user.lastActiveAt)],
            ...(user.admin
              ? ([
                  ["Admin role", user.adminRoleName ?? "No role"],
                  ["Two-factor", user.twoFactorEnabled ? "On" : "Off"],
                ] as [string, string][])
              : []),
          ]}
        />
      </ComponentCard>
      <ComponentCard title="Subscription">
        {user.subscription &&
          paysForSubscription &&
          billing.connected &&
          Object.values(subscriptionActions).some(Boolean) && (
            <SubscriptionActions
              userId={user.id}
              email={user.email}
              status={user.subscription.status as "TRIALING" | "ACTIVE" | "PAST_DUE"}
              cancelAtPeriodEnd={user.subscription.cancelAtPeriodEnd}
              periodEnd={formatDate(user.subscription.currentPeriodEnd)}
              planChange={Boolean(user.subscription.pendingPlanId)}
              can={subscriptionActions}
            />
          )}
        <Subscription user={user} billing={billing} />
      </ComponentCard>
      <ComponentCard title="Account" className="xl:col-span-2">
        {Object.values(account).some(Boolean) && (
          <AccountActions
            userId={user.id}
            email={user.email}
            emailVerified={user.emailVerified}
            admin={user.admin}
            blocked={user.blocked}
            sessions={user.sessions.length}
            paysForSubscription={paysForSubscription}
            can={account}
          />
        )}
        <Account user={user} />
      </ComponentCard>
      <ComponentCard title="Free access" className="xl:col-span-2">
        {canManageAccess && (
          <AccessActions
            userId={user.id}
            email={user.email}
            emailVerified={user.emailVerified}
            activePlan={activeGrant ? grantPlanLabel(activeGrant) : null}
            paysForSubscription={paysForSubscription}
          />
        )}
        <FreeAccess user={user} />
      </ComponentCard>
      <ComponentCard title="Trial and linked accounts" className="xl:col-span-2">
        <Trial user={user} />
      </ComponentCard>
    </div>
  );
}
