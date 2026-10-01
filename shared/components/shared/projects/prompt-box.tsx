import { ChevronDown, Plus } from "lucide-react";

export function PromptBox() {
  return (
    <div
      aria-disabled="true"
      title="Coming soon"
      className="bg-panel rounded-ui-lg flex flex-col gap-2 p-4"
    >
      <textarea
        disabled
        rows={2}
        placeholder="Describe the edit"
        className="placeholder:text-subtle block w-full resize-none bg-transparent outline-none disabled:cursor-default"
      />
      <div className="flex items-center gap-2">
        <span className="bg-raised text-subtle font-strong rounded-ui flex h-6 items-center gap-1 px-2">
          <Plus className="size-4" />
          Add files
        </span>
        <span className="bg-raised text-subtle rounded-ui flex h-6 items-center gap-1 pr-1 pl-2">
          Style
          <ChevronDown className="size-4" />
        </span>
        <span className="flex-1" />
        <span className="bg-raised text-subtle font-strong rounded-ui flex h-6 items-center px-2">
          Start
        </span>
      </div>
    </div>
  );
}
