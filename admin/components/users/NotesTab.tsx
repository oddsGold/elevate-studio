import { CARD_NOTES, listUserNotes } from "@/server/modules/admin-users/notes";
import ComponentCard from "@admin/components/common/ComponentCard";
import { Note } from "@admin/components/users/CardParts";
import NoteForm from "@admin/components/users/NoteForm";
import { formatDateTime } from "@admin/components/users/format";

export default async function NotesTab({
  userId,
  canWrite,
}: {
  userId: string;
  canWrite: boolean;
}) {
  const notes = await listUserNotes(userId);
  return (
    <ComponentCard
      title="Notes"
      desc="Notes from admins about this user, newest first. They can't be changed or deleted."
    >
      {canWrite && <NoteForm userId={userId} />}
      {notes.length === 0 ? (
        <Note>No notes yet.</Note>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {notes.map((note) => (
            <li key={note.id} className="py-4 first:pt-0 last:pb-0">
              <p className="text-theme-xs text-gray-500 dark:text-gray-400">
                <span className="font-medium text-gray-700 dark:text-gray-300">
                  {note.authorEmail || note.authorName || "Unknown"}
                </span>{" "}
                · {formatDateTime(note.createdAt)}
              </p>
              <p className="text-theme-sm mt-1.5 break-words whitespace-pre-wrap text-gray-800 dark:text-white/90">
                {note.text}
              </p>
            </li>
          ))}
        </ul>
      )}
      {notes.length === CARD_NOTES && <Note>Showing the latest {CARD_NOTES} notes.</Note>}
    </ComponentCard>
  );
}
