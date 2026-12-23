import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cn } from 'cn';
import { isValidElement } from 'react';
import type { VariantProps } from 'tailwind-variants';

import { buttonVariants } from '#ui/button-variants';
import { Spinner } from '#ui/spinner';

export interface ButtonProps extends ButtonPrimitive.Props, VariantProps<typeof buttonVariants> {
  /**
   * Apply a click effect to the button
   *
   * @default true
   */
  clickEffect?: boolean;
  /**
   * Show a loading indicator
   *
   * @default false
   */
  isLoading?: boolean;
}

export const Button = (props: ButtonProps) => {
  const {
    variant = 'default',
    size = 'md',
    clickEffect = true,
    pill = false,
    isLoading = false,
    type = 'button',
    disabled = false,
    className,
    children,
    ...rest
  } = props;
  // Rendered as a link (`render={<a href="…" />}`, `nativeButton={false}`),
  // it stays a link: Base UI gives a non-native button `role="button"`, and
  // `type` is a native button's.
  const link = isValidElement<{ href?: string }>(rest.render) && rest.render.props.href !== undefined;

  return (
    <ButtonPrimitive
      className={cn(buttonVariants({ clickEffect, pill, size, variant }), className)}
      data-pill={pill || undefined}
      data-size={size}
      data-slot="button"
      data-state={isLoading ? 'loading' : 'idle'}
      data-variant={variant}
      disabled={disabled || isLoading}
      type={rest.nativeButton === false ? undefined : type}
      {...rest}
      {...(link ? { role: rest.role } : null)}
      aria-busy={isLoading || undefined}
    >
      {isLoading ? (
        <>
          <span aria-hidden className="invisible">
            {children}
          </span>
          <span className="sr-only">{children}</span>
          <span className="absolute inset-0 flex items-center justify-center">
            <Spinner aria-hidden />
          </span>
        </>
      ) : (
        children
      )}
    </ButtonPrimitive>
  );
};
