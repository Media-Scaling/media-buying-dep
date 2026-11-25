import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

/** Up to two initials from a display name ("Jane Doe" -> "JD"). */
function initialsOf(name: string) {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "A") + (words[1]?.[0] ?? "")).toUpperCase();
}

/**
 * A teammate's picture, falling back to their initials on the grey gradient
 * used across the app shell while the image loads or when there is none.
 */
export function UserAvatar({
  name,
  src,
  className,
  fallbackClassName,
}: {
  name: string;
  src?: string | null | undefined;
  className?: string;
  fallbackClassName?: string;
}) {
  return (
    <Avatar className={cn("size-8", className)}>
      {src ? <AvatarImage src={src} alt="" className="object-cover" /> : null}
      <AvatarFallback
        delayMs={src ? 400 : 0}
        className={cn(
          "bg-gradient-to-b from-[#8e8e93] to-[#636366] text-[11px] font-semibold text-white dark:to-[#48484a]",
          fallbackClassName,
        )}
      >
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>
  );
}
