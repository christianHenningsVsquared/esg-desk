import * as React from "react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-brand border-brand text-on-brand hover:bg-brand-strong hover:border-brand-strong",
  secondary: "bg-surface-raised border-line-strong text-ink hover:bg-surface-sunken",
  ghost: "bg-transparent border-transparent text-brand hover:bg-brand-soft",
  danger: "bg-surface-raised border-critical text-critical hover:bg-critical-soft",
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary: max. once per view, for the action the screen exists for. danger: destructive, always with an in-page confirm step. */
  variant?: ButtonVariant;
  size?: "md" | "sm";
  /** Leading lucide-react icon element, e.g. <Check />. Sized automatically. */
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center gap-2 whitespace-nowrap rounded-md border font-semibold transition-colors duration-150",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        "disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
        size === "md" ? "h-9 px-4 text-[14px] leading-5" : "h-7 px-3 text-[13px] leading-5",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});
