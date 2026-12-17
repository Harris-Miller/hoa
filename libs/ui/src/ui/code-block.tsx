'use client';

import type * as React from 'react';
import { tv } from 'tailwind-variants';
import type { VariantProps } from 'tailwind-variants';

import { cn } from '#ui/hoa/cn';

// Trimmed from shadcn.io Code Block (@shadcnio/base/code-block): container and content only. Header, actions, copy
// button, footer, line numbers and syntax highlighting are not used by the transcript; add them from the registry when
// needed.
const codeBlockVariants = tv({
  base: 'rounded-lg text-sm data-[size=sm]:text-xs has-[>[data-slot=code-block-content]:focus-visible]:ring-3 has-[>[data-slot=code-block-content]:focus-visible]:ring-ring/50 group/code-block relative flex w-full min-w-0 flex-col overflow-hidden',
  defaultVariants: {
    variant: 'default',
  },
  variants: {
    variant: {
      default:
        'border border-input text-foreground dark:bg-input/30 has-[>[data-slot=code-block-content]:focus-visible]:border-ring',
      destructive: 'border border-destructive/30 text-destructive dark:border-destructive/40',
    },
  },
});

const CodeBlock = ({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof codeBlockVariants> & { size?: 'default' | 'sm' }) => {
  return (
    <div
      className={cn(codeBlockVariants({ variant }), className)}
      data-size={size}
      data-slot="code-block"
      data-variant={variant}
      {...props}
    />
  );
};

const CodeBlockContent = ({
  className,
  children,
  wrap = false,
  ...props
}: React.ComponentProps<'pre'> & {
  /** Wrap long lines instead of scrolling. */
  wrap?: boolean;
}) => {
  return (
    <pre
      className={cn(
        'px-3 py-3 leading-relaxed group-data-[size=sm]/code-block:px-2.5 group-data-[size=sm]/code-block:py-2.5 scroll-fade-x data-wrap:scroll-fade-y data-wrap:wrap-break-word min-h-0 min-w-0 overflow-auto text-start font-mono outline-none data-wrap:whitespace-pre-wrap',
        className,
      )}
      data-slot="code-block-content"
      data-wrap={wrap || undefined}
      dir="ltr"
      // The content scrolls, so a keyboard must be able to focus and scroll it.
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      {...props}
    >
      <code
        className="min-h-lh in-data-wrap:min-w-0 grid min-w-max content-start [font-variant-ligatures:none]"
        data-slot="code-block-code"
      >
        {children}
      </code>
    </pre>
  );
};

export { CodeBlock, CodeBlockContent, codeBlockVariants };
