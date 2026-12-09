import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";

const buttonVariants = cva("ui-button", {
  variants: {
    variant: { primary: "ui-primary", ghost: "ui-ghost", outline: "ui-outline" },
    size: { default: "", icon: "ui-icon", small: "ui-small" },
  },
  defaultVariants: { variant: "primary", size: "default" },
});

export function Button({ className, variant, size, asChild, type, ...props }:
  React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : "button";
  return <Component data-slot="button" className={cn(buttonVariants({ variant, size }), className)}
    {...(!asChild && { type: type ?? "button" })} {...props} />;
}
