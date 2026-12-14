import { cn } from "@/lib/utils";

/** The letters of a name: the first of its first two words ("Northcast Foundry" is "NF"). */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Who or what a conversation is: round for a person, square for anything else; dark for the Team room, soft for a
 * customer, lilac otherwise. The shape and the tone only decorate: the name is always written next to it.
 */
export function ChatAvatar({
  name,
  round,
  tone = "lilac",
  className,
}: {
  name: string;
  round: boolean;
  tone?: "lilac" | "dark" | "soft";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center text-sm font-semibold",
        round ? "rounded-full" : "rounded-lg",
        tone === "dark" && "bg-ink text-white",
        tone === "soft" && "bg-panel-soft text-panel-soft-ink ring-1 ring-line",
        tone === "lilac" && "bg-lilac text-violet-ink",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
