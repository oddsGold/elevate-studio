"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { NOTE_MAX_LENGTH } from "@/server/modules/admin-users/note-limits";
import FormError from "@admin/components/auth/FormError";
import TextArea from "@admin/components/form/TextArea";
import Button from "@admin/components/ui/button/Button";
import { addNoteAction } from "@admin/app/actions/users";

export default function NoteForm({ userId }: { userId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    setError(null);
    startTransition(async () => {
      const result = await addNoteAction(userId, text);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setText("");
      router.refresh();
    });
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <label htmlFor="note" className="block text-sm text-gray-700 dark:text-gray-400">
        New note
      </label>
      <TextArea
        id="note"
        rows={3}
        value={text}
        onChange={setText}
        maxLength={NOTE_MAX_LENGTH}
        placeholder="What should other admins know about this user? Notes can't be changed or deleted."
      />
      <FormError message={error} />
      <div className="flex justify-end">
        <Button size="sm" type="submit" disabled={isPending || !text.trim()}>
          {isPending ? "Saving..." : "Add note"}
        </Button>
      </div>
    </form>
  );
}
