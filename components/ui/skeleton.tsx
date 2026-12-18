// Skeleton primitive: a pulsing placeholder block.

import { cn } from "@/lib/utils"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-accent motion-safe:animate-pulse rounded-inline", className)}
      {...props}
    />
  )
}

export { Skeleton }
