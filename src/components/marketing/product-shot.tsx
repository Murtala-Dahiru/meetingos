import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * A real screen of MeetingOS, filled with sample data. Every picture on the
 * site comes from the running product (docs/DESIGN-SYSTEM.md says how to take
 * them again), so the page can never promise something the product doesn't do.
 */
export function ProductShot({
  src,
  alt,
  width = 2880,
  height = 1800,
  priority,
  tone = "light",
  sizes = "(min-width: 1280px) 1200px, (min-width: 640px) 100vw, 200vw",
  focus = "left",
  className,
}: {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  priority?: boolean;
  tone?: "light" | "dark";
  sizes?: string;
  /** Which side stays in view on a phone, where the picture is cropped to stay readable. */
  focus?: "left" | "center" | "right";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl sm:rounded-2xl",
        tone === "dark" ? "shadow-[0_40px_120px_-20px_rgb(0_0_0/0.7)] ring-1 ring-white/15" : "shadow-[0_2px_6px_rgb(20_26_48/0.06),0_30px_80px_-20px_rgb(20_26_48/0.28)] ring-1 ring-black/10",
        className,
      )}
    >
      <Image src={src} alt={alt} width={width} height={height} priority={priority} sizes={sizes} className={cn("h-auto w-full max-sm:aspect-[4/5] max-sm:object-cover", { left: "max-sm:object-left-top", center: "max-sm:object-top", right: "max-sm:object-right-top" }[focus])} />
    </div>
  );
}
