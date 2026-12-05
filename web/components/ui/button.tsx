import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  // DESIGN.md §3: nhãn trên primary ≥ 4.5:1 ở cả hai theme; nhấn thu nhỏ 0.98 (transform, 120 ms, ease-out).
  // Dispatch: nút là phím máy — mono, góc gần vuông; nút chính hổ phách chữ hoa.
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-sm font-mono text-ui font-medium transition-[color,background-color,border-color,transform] duration-fast ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary font-bold uppercase tracking-[0.06em] text-primary-foreground shadow-[inset_0_0_0_1px_hsl(var(--link)/0.6),0_8px_24px_-12px_hsl(var(--primary)/0.7)] hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-transparent hover:border-muted-foreground/50 hover:bg-surface-2",
        secondary: "border border-border-strong bg-surface-2 text-foreground hover:border-input hover:bg-surface-2/70",
        ghost: "text-foreground hover:bg-surface-2",
        link: "text-link underline-offset-4 hover:underline active:scale-100",
        success: "border border-save/40 bg-save/10 text-save hover:bg-save/20",
      },
      size: {
        default: "h-9 px-4",
        sm: "h-8 px-3 text-xs",
        xs: "h-7 px-2 text-xs",
        lg: "h-11 px-6 text-sm",
        icon: "h-9 w-9",
        "icon-sm": "h-8 w-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
});
Button.displayName = "Button";
