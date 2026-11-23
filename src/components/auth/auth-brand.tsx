/**
 * Top of every sign-in card: the Media Scaling mark over the "MEDIA SCALING"
 * lockup (Montserrat 800, as in the sidebar). The card's own h1 follows.
 */
export function AuthBrand() {
  return (
    <div className="mb-5 flex flex-col items-center gap-2 text-center">
      <img
        src="/brand/media-scaling-mark.png"
        alt=""
        width={44}
        height={44}
        className="size-11 object-contain"
      />
      <p className="leading-[1.15]">
        <span className="block font-display text-[13px] font-extrabold tracking-[0.02em]">
          MEDIA SCALING
        </span>
        <span className="block text-[11px] text-muted-foreground">Media Buying Hub</span>
      </p>
    </div>
  );
}

/** Centered page + card shell shared by the /auth screens. */
export const authPageClass =
  "flex min-h-screen items-center justify-center bg-background px-4 py-10";
export const authCardClass = "w-full max-w-sm rounded-2xl bg-card p-7 shadow-card";
export const authTitleClass = "text-center text-[22px] leading-tight font-bold tracking-[-0.015em]";
export const authLeadClass = "mt-1 text-center text-[13px] text-muted-foreground";
