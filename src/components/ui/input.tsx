import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

// Source-owned shadcn-style Input, using the site's existing semantic tokens.
export function Input({className,type,...props}:ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={cn("flex min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-base text-foreground transition-colors outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm",className)} {...props}/>;
}
