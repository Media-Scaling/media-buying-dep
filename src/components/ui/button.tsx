import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Apple-style buttons. Primary actions are accent-filled pills; secondary
 * actions are pills on the neutral fill. `cta` is kept as an alias of the
 * primary pill so existing screens keep their API.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-[13px] font-semibold tracking-[-0.006em] cursor-pointer transition-[background-color,color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary-fill text-primary-fill-foreground hover:bg-primary-fill/90 active:bg-primary-fill/80",
        cta: "bg-primary-fill text-primary-fill-foreground hover:bg-primary-fill/90 active:bg-primary-fill/80",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80",
        outline: "bg-card text-foreground shadow-control hover:bg-accent active:bg-fill",
        secondary: "bg-fill text-foreground hover:bg-fill-strong active:bg-fill-strong",
        ghost: "text-foreground hover:bg-fill active:bg-fill-strong",
        link: "rounded-md text-primary hover:underline underline-offset-4",
      },
      size: {
        default: "h-8 px-4",
        sm: "h-7 px-3 text-xs",
        lg: "h-10 px-6 text-[15px]",
        icon: "size-8",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
