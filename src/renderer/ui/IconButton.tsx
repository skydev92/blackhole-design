import clsx from "clsx";
import type { LucideIcon } from "lucide-react";
import type { ComponentPropsWithRef } from "react";

type Props = ComponentPropsWithRef<"button"> & { label: string; icon: LucideIcon };

export function IconButton({ label, icon: Icon, className, ...props }: Props) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={clsx(
        "grid size-7 shrink-0 place-items-center rounded-md text-tertiary hover:bg-hover hover:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary",
        className,
      )}
      {...props}
    >
      <Icon size={16} strokeWidth={1.75} />
    </button>
  );
}
