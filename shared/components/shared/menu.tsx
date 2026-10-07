import { cn } from "@/shared/lib/utils";

export function MenuPanel({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="menu"
      className={cn("bg-panel shadow-menu rounded-ui-lg absolute z-20 w-44 py-2", className)}
    >
      {children}
    </div>
  );
}

type MenuItemProps = {
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
};

export function MenuItem({ onSelect, danger = false, disabled = false, children }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "hover:bg-raised-hover flex h-6 w-full items-center px-2 text-left",
        danger ? "text-danger-text" : "text-foreground",
        "disabled:text-subtle disabled:cursor-default disabled:hover:bg-transparent",
      )}
    >
      {children}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="bg-border-strong mb-2 h-px" />;
}
