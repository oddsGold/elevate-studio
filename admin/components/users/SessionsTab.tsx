import type { UserCard } from "@/server/modules/admin-users/card";
import ComponentCard from "@admin/components/common/ComponentCard";
import { Cell, Note, SimpleTable } from "@admin/components/users/CardParts";
import { deviceLabel, formatDateTime, placeLabel } from "@admin/components/users/format";

export default function SessionsTab({ user }: { user: UserCard }) {
  return (
    <ComponentCard
      title="Signed-in devices"
      desc="Sessions that are still valid, the most recently used first."
    >
      <SimpleTable
        columns={["Device", "Place", "IP address", "Signed in", "Last used", "Expires"]}
        empty="The user isn't signed in anywhere."
      >
        {user.sessions.map((session) => (
          <tr key={session.id}>
            <Cell>
              <span title={session.userAgent ?? undefined}>{deviceLabel(session.userAgent)}</span>
            </Cell>
            <Cell muted>{placeLabel(session.city, session.country)}</Cell>
            <Cell muted>{session.ipAddress ?? "—"}</Cell>
            <Cell muted>{formatDateTime(session.createdAt)}</Cell>
            <Cell muted>{formatDateTime(session.updatedAt)}</Cell>
            <Cell muted>{formatDateTime(session.expiresAt)}</Cell>
          </tr>
        ))}
      </SimpleTable>
      <Note>
        The place comes from the IP address at sign-in. Sessions started before Dec 12, 2026 have no
        place.
      </Note>
    </ComponentCard>
  );
}
