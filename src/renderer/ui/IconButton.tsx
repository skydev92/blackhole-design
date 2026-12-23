import clsx from "clsx";
import type { LucideIcon } from "lucide-react";
import type { ComponentPropsWithRef } from "react";

type Props = ComponentPropsWithRef<"button"> & { label: string; icon: LucideIcon; pressed?: boolean };

export function IconButton({ label, icon: Icon, pressed, className, ...props }: Props) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={clsx(
        "grid size-7 shrink-0 place-items-center rounded-md text-tertiary hover:bg-hover hover:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary",
        "disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-selected aria-pressed:text-primary",
        className,
      )}
      {...props}
    >
      <Icon size={16} strokeWidth={1.75} />
    </button>
  );
}
