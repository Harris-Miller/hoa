'use client';

import { Questionnaire as QuestionnairePrimitive } from '@shadcn/react/questionnaire';
import { cn } from 'cn';
import { CheckIcon } from 'lucide-react';
import type * as React from 'react';

import type { Button } from '#ui/button';
import { buttonVariants } from '#ui/button-variants';

const Questionnaire = ({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Root>) => {
  return (
    <QuestionnairePrimitive.Root
      className={cn('gap-4 flex w-full min-w-0 flex-col', className)}
      data-slot="questionnaire"
      {...props}
    />
  );
};

const QuestionnaireProgress = ({
  className,
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Progress>) => {
  return (
    <QuestionnairePrimitive.Progress
      className={cn('text-xs min-h-[1lh] w-fit min-w-[14ch] font-medium text-muted-foreground tabular-nums', className)}
      data-slot="questionnaire-progress"
      {...props}
    />
  );
};

const QuestionnaireItem = ({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Item>) => {
  return (
    <QuestionnairePrimitive.Item
      className={cn(
        'flex flex-col gap-4 min-w-0 border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      data-slot="questionnaire-item"
      {...props}
    />
  );
};

const QuestionnaireTitle = ({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Title>) => {
  return (
    <QuestionnairePrimitive.Title
      className={cn(
        'text-base leading-snug font-medium [&:not(:has(~[data-slot=questionnaire-description]))]:mb-4 font-heading text-pretty',
        className,
      )}
      data-slot="questionnaire-title"
      {...props}
    />
  );
};

const QuestionnaireDescription = ({
  className,
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Description>) => {
  return (
    <QuestionnairePrimitive.Description
      className={cn('text-sm text-pretty text-muted-foreground', className)}
      data-slot="questionnaire-description"
      {...props}
    />
  );
};

const QuestionnaireChoices = ({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Choices>) => {
  return (
    <QuestionnairePrimitive.Choices
      className={cn('gap-2 group/questionnaire-choices grid min-w-0', className)}
      data-slot="questionnaire-choices"
      {...props}
    />
  );
};

const QuestionnaireChoice = ({
  children,
  className,
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Choice>) => {
  return (
    <QuestionnairePrimitive.Choice
      className={cn(
        'border-input dark:bg-input/20 hover:bg-muted/50 data-checked:border-primary/40 data-checked:bg-muted dark:data-checked:bg-muted data-invalid:border-destructive has-[>input:focus-visible]:border-ring has-[>input:focus-visible]:ring-ring/50 gap-2.5 rounded-lg border bg-transparent px-3 py-2.5 text-sm has-[>input:focus-visible]:ring-3 group/questionnaire-choice relative flex min-h-11 cursor-pointer select-none items-start text-start outline-none transition-colors',
        'data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50',
        className,
      )}
      data-slot="questionnaire-choice"
      {...props}
    >
      <QuestionnairePrimitive.ChoiceInput
        className="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
        data-slot="questionnaire-choice-input"
      />
      <span
        aria-hidden="true"
        className="border-input dark:bg-input/30 group-data-checked/questionnaire-choice:bg-primary dark:group-data-checked/questionnaire-choice:bg-primary group-data-checked/questionnaire-choice:text-primary-foreground group-data-checked/questionnaire-choice:border-primary size-4 translate-y-[--spacing(0.45)] group-has-data-[slot=questionnaire-choice-description]/questionnaire-choice:translate-y-0.5 rounded-[4px] pointer-events-none relative flex shrink-0 items-center justify-center border group-data-[type=radio]/questionnaire-choice:rounded-full"
        data-slot="questionnaire-choice-indicator"
      >
        <span
          className="bg-primary-foreground size-2 hidden rounded-full group-data-checked/questionnaire-choice:block group-data-[type=checkbox]/questionnaire-choice:hidden"
          data-slot="questionnaire-choice-indicator-dot"
        />
        <CheckIcon
          aria-hidden="true"
          className="hidden size-4 group-data-checked/questionnaire-choice:block group-data-[type=radio]/questionnaire-choice:hidden"
          data-slot="questionnaire-choice-indicator-check"
        />
      </span>
      <QuestionnairePrimitive.ChoiceLabel
        className="gap-0.5 flex min-w-0 flex-1 flex-col leading-snug"
        data-slot="questionnaire-choice-label"
      >
        {children}
      </QuestionnairePrimitive.ChoiceLabel>
      <QuestionnairePrimitive.ChoiceShortcut
        className="border-input bg-background text-muted-foreground size-5 translate-y-[--spacing(0.45)] group-has-data-[slot=questionnaire-choice-description]/questionnaire-choice:translate-y-0.5 items-center justify-center rounded-md border font-mono text-[0.625rem] font-medium leading-none pointer-events-none ms-auto hidden shrink-0 group-data-[shortcut]/questionnaire-choice:inline-flex"
        data-slot="questionnaire-choice-shortcut"
      />
    </QuestionnairePrimitive.Choice>
  );
};

const QuestionnaireChoiceDescription = ({ className, ...props }: React.ComponentProps<'span'>) => {
  return (
    <span className={cn('text-muted-foreground', className)} data-slot="questionnaire-choice-description" {...props} />
  );
};

const QuestionnaireInput = ({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Input>) => {
  return (
    <div className="w-full group/questionnaire-input relative min-w-0" data-slot="questionnaire-input-wrapper">
      <QuestionnairePrimitive.Input
        className={cn(
          'dark:bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 disabled:bg-input/50 dark:disabled:bg-input/80 h-8 rounded-lg border bg-transparent px-2.5 py-1 text-base focus-visible:ring-3 aria-invalid:ring-3 md:text-sm min-h-11 w-full min-w-0 outline-none transition-[color,box-shadow,background-color] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0',
          'selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground',
          className,
        )}
        data-slot="questionnaire-input"
        {...props}
      />
    </div>
  );
};

const QuestionnaireError = ({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Error>) => {
  return (
    <QuestionnairePrimitive.Error
      className={cn('mt-2 text-sm text-destructive', className)}
      data-slot="questionnaire-error"
      {...props}
    />
  );
};

const QuestionnaireActions = ({ className, ...props }: React.ComponentProps<'div'>) => {
  return (
    <div
      className={cn(
        'gap-2 sm:min-h-8 grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center',
        className,
      )}
      data-slot="questionnaire-actions"
      {...props}
    />
  );
};

const QuestionnairePrevious = ({
  children,
  className,
  size = 'md',
  variant = 'outline',
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Previous> &
  Pick<React.ComponentProps<typeof Button>, 'size' | 'variant'>) => {
  return (
    <QuestionnairePrimitive.Previous
      className={cn(
        buttonVariants({ size, variant }),
        'col-start-1 row-start-1 min-h-11 justify-self-start sm:min-h-0',
        className,
      )}
      data-size={size}
      data-slot="questionnaire-previous"
      data-variant={variant}
      {...props}
    >
      {children ?? 'Previous'}
    </QuestionnairePrimitive.Previous>
  );
};

const QuestionnaireSkip = ({
  children,
  className,
  size = 'md',
  variant = 'outline',
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Skip> &
  Pick<React.ComponentProps<typeof Button>, 'size' | 'variant'>) => {
  return (
    <QuestionnairePrimitive.Skip
      className={cn(
        buttonVariants({ size, variant }),
        'col-start-2 row-start-1 min-h-11 justify-self-end sm:min-h-0',
        className,
      )}
      data-size={size}
      data-slot="questionnaire-skip"
      data-variant={variant}
      {...props}
    >
      {children ?? 'Skip'}
    </QuestionnairePrimitive.Skip>
  );
};

const QuestionnaireNext = ({
  children,
  className,
  size = 'md',
  variant = 'default',
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Next> &
  Pick<React.ComponentProps<typeof Button>, 'size' | 'variant'>) => {
  return (
    <QuestionnairePrimitive.Next
      className={cn(
        buttonVariants({ size, variant }),
        'col-start-3 row-start-1 min-h-11 justify-self-end sm:min-h-0',
        className,
      )}
      data-size={size}
      data-slot="questionnaire-next"
      data-variant={variant}
      {...props}
    >
      {children ?? 'Next'}
    </QuestionnairePrimitive.Next>
  );
};

const QuestionnaireSubmit = ({
  children,
  className,
  size = 'md',
  variant = 'default',
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Submit> &
  Pick<React.ComponentProps<typeof Button>, 'size' | 'variant'>) => {
  return (
    <QuestionnairePrimitive.Submit
      className={cn(
        buttonVariants({ size, variant }),
        'col-start-3 row-start-1 min-h-11 justify-self-end sm:min-h-0',
        className,
      )}
      data-size={size}
      data-slot="questionnaire-submit"
      data-variant={variant}
      {...props}
    >
      {children ?? 'Submit'}
    </QuestionnairePrimitive.Submit>
  );
};

export {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
};
