import clsx from "clsx";
import type { ComponentProps } from "react";

export function ActionButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={clsx(
        "shrink-0 rounded-md border border-line-strong px-2.5 py-1 font-medium hover:bg-hover disabled:text-tertiary disabled:hover:bg-transparent",
        className,
      )}
      {...props}
    />
  );
}
