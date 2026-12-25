import { useAtom, useAtomMount, useAtomSet, useAtomValue } from '@effect/atom-react';
import { ImageAttachmentRejected } from '@lib/orchestration/harness/composerImageAttachment';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import { cn } from 'cn';
import { Paperclip } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, FC, ReactNode, SubmitEvent } from 'react';

import { Button } from '#ui/button';

import { selectedBackendHarnessFailureAtom, selectedHandoffSourceAtom } from '../../../atoms/backendState.atoms.ts';
import {
  handoffSessionAtomFn,
  hydrateSharedComposerAtom,
  refreshSessionFsListingAtomFn,
  restoreUnknownFirstSendAtomFn,
  setConfigOptionAtomFn,
} from '../../../atoms/boundHarnessAtoms.ts';
import { composerFocusEndAtom } from '../../../atoms/composer.atoms.ts';
import { handoffSourceAtom, handoffSourceKey } from '../../../atoms/handoffState.atoms.ts';
import type { MidTurnSend } from '../../../atoms/userSettings/userSettings.atoms.ts';
import { useSelectedSessionFsListing } from '../../../atoms/useSelectedSessionFsListing.ts';
import { unknownFirstSendAtom, virtualSessionAtom } from '../../../atoms/virtualSession.atoms.ts';
import { classifyFileDrop, filesFromDataTransfer } from '../../../host/composerImageTransfer.ts';
import { ConfigChipRow } from '../configChips/ConfigChipRow.tsx';
import { useElicitationReply } from '../pendingInteractions/useElicitationReply.ts';
import { UsagePopover } from '../usage/UsagePopover.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { COMPOSER_CHIP_ROW_CLASS, COMPOSER_SURFACE_CLASS } from './composerChrome.ts';
import { ComposerImageAttachments } from './ComposerImageAttachments.tsx';
import { composerPlaceholder } from './composerPlaceholder.ts';
import { ComposerPromptEditor } from './editor/ComposerPromptEditor.tsx';
import { HandoffNotices } from './HandoffNotices.tsx';
import { latestPlanFilePath } from './latestPlanFilePath.ts';
import { ComposerCommandMenu } from './menu/ComposerCommandMenu.tsx';
import { ComposerMentionMenu } from './menu/ComposerMentionMenu.tsx';
import { useComposerMenu } from './menu/useComposerMenu.ts';
import { PlanFileBanner } from './PlanFileBanner.tsx';
import { SendButton } from './SendButton.tsx';
import { SendRecovery } from './SendRecovery.tsx';
import { SessionActionsStrip } from './SessionActionsStrip.tsx';

const HandoffModal = lazy(() => import('./HandoffModal.tsx').then(module => ({ default: module.HandoffModal })));

export const Composer: FC<{
  readonly aboveComposer?: ReactNode;
}> = memo(({ aboveComposer }) => {
  useAtomMount(hydrateSharedComposerAtom);
  const firstSend = useAtomValue(unknownFirstSendAtom);
  const virtual = useAtomValue(virtualSessionAtom);
  const restoreFirstSend = useAtomSet(restoreUnknownFirstSendAtomFn);
  const {
    attachImages,
    cancelPromptTurn,
    chatItems,
    composer,
    configOptions,
    edit,
    getConfigOptionIndex,
    handoffHubUnavailableReason,
    isVirtual,
    onClientError,
    selectableLaunchTargets,
    selectedLaunchTarget,
    selectedSession,
    selectedSessionId,
    setVirtualLaunchTarget,
    submit,
    unavailableReasons,
    unqueueMessage,
    usableLaunchTargets,
  } = useSessionChatSurface();
  const {
    action,
    attachments,
    availableCommands,
    canEdit,
    controlsEnabled,
    draft,
    draftError,
    locked: chromeLocked,
    queued,
  } = composer;
  const setDraft = useCallback(
    (text: string) => {
      edit({ draft: text });
    },
    [edit],
  );
  const planFilePath = useMemo(() => latestPlanFilePath(chatItems), [chatItems]);
  const harnessFailure = useAtomValue(selectedBackendHarnessFailureAtom);
  const { fsListing, selectedSessionId: activeSessionId, sessionCwd } = useSelectedSessionFsListing();
  const setConfigOption = useAtomSet(setConfigOptionAtomFn, { mode: 'promise' });
  const handoffSession = useAtomSet(handoffSessionAtomFn, { mode: 'promise' });
  const refreshFsListing = useAtomSet(refreshSessionFsListingAtomFn, { mode: 'promise' });
  const onMentionOpen = useCallback(() => {
    if (activeSessionId === undefined || sessionCwd === undefined) {
      return;
    }
    refreshFsListing({ cwd: sessionCwd, sessionId: activeSessionId }).catch(() => undefined);
  }, [activeSessionId, refreshFsListing, sessionCwd]);
  const { cancelElicitation } = useElicitationReply();

  const [handoffModalOpen, setHandoffModalOpen] = useState(false);
  const handoffSourceLocation = useAtomValue(selectedHandoffSourceAtom);
  const handoffSource = useAtomValue(
    handoffSourceAtom(
      selectedLaunchTarget === undefined || selectedSessionId === undefined
        ? ''
        : handoffSourceKey(selectedLaunchTarget, selectedSessionId),
    ),
  );
  const {
    close: closeComposerMenu,
    commandMenuProps,
    editorAria,
    keyHandlers,
    mentionMenuProps,
    onChange: onComposerChange,
    syncCursorRef,
  } = useComposerMenu({
    attachImages,
    availableCommands,
    draft,
    fsListing,
    launchTarget: selectedLaunchTarget,
    onClientError,
    onMentionOpen,
    sessionCwd,
    setDraft,
    targetId: composer.target?._tag === 'Virtual' ? composer.target.blobId : composer.target?.sessionId,
  });
  const focusComposerEndRef = useRef<(() => void) | null>(null);

  const [focusEndSessionId, setFocusEndSessionId] = useAtom(composerFocusEndAtom);
  useEffect(() => {
    if (focusEndSessionId === undefined || !canEdit) {
      return undefined;
    }
    // A frame later: the editor turns editable and takes the new draft after this commit.
    const frame = requestAnimationFrame(() => {
      if (focusEndSessionId === selectedSessionId) {
        focusComposerEndRef.current?.();
      }
      setFocusEndSessionId(undefined);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [canEdit, focusEndSessionId, selectedSessionId, setFocusEndSessionId]);

  const onAttachImages = () => {
    if (!canEdit) {
      return;
    }
    attachImages({ _tag: 'Pick' })
      .catch(onClientError)
      .finally(() => {
        focusComposerEndRef.current?.();
      });
  };

  const [dragActive, setDragActive] = useState(false);

  /** Shared by paste and drop. Attach pasted and dropped files. */
  const attachFiles = useCallback(
    (files: readonly File[]) => {
      if (!canEdit) {
        return;
      }
      attachImages({ _tag: 'Files', files })
        .catch(onClientError)
        .finally(() => {
          focusComposerEndRef.current?.();
        });
    },
    [attachImages, canEdit, onClientError],
  );

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  const onDragOver = (event: DragEvent) => {
    if (!hasFiles(event)) {
      return;
    }
    event.preventDefault();
    setDragActive(canEdit);
  };
  const onDragLeave = (event: DragEvent) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setDragActive(false);
  };
  // File drops need HTML5 DnD: desktop's `tauri.conf.json` sets `dragDropEnabled: false` (Tauri otherwise intercepts them on Windows).
  const onDrop = (event: DragEvent) => {
    setDragActive(false);
    if (!hasFiles(event)) {
      return;
    }
    // Always claim a file drop so the webview never navigates to it.
    event.preventDefault();
    if (!canEdit) {
      return;
    }
    const result = classifyFileDrop({ files: filesFromDataTransfer(event.dataTransfer) });
    if (result._tag === 'Images') {
      attachFiles(result.files);
      if (result.skippedMessage !== undefined) {
        onClientError(new ImageAttachmentRejected({ message: result.skippedMessage }));
      }
    } else if (result._tag === 'NotImages') {
      onClientError(new ImageAttachmentRejected({ message: result.message }));
    }
  };

  // Enter, the form and the other-mode Send button perform only Send or Steering, never Prompt turn cancel (desktop
  // ADR-0018). Shared with SendButton so closing the Composer Menu on Send lives in one place.
  const submitDraft = (mode?: MidTurnSend) => {
    if (action._tag !== 'Send' && action._tag !== 'Steer') {
      return;
    }
    if (action._tag === 'Send') {
      closeComposerMenu();
    }
    submit(mode).catch(onClientError);
  };

  const onCancelPrompt = () => {
    cancelPromptTurn()?.catch(onClientError);
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (action._tag === 'CancelTurn') {
      onCancelPrompt();
      return;
    }
    submitDraft();
  };

  const configControlsDisabled = !controlsEnabled || selectedLaunchTarget === undefined;
  const unavailableModelIds =
    selectedLaunchTarget === undefined ? undefined : getConfigOptionIndex(selectedLaunchTarget)?.unavailableModelIds;

  const onConfigOptionChange = (diff: ConfigValueDiff) => {
    if (selectedLaunchTarget === undefined) {
      return;
    }
    // Virtual writes the blob only (AtomFn); Session arm sends live setConfigOption.
    setConfigOption(
      diff.type === 'boolean'
        ? {
            configId: diff.configId,
            launchTarget: selectedLaunchTarget,
            type: 'boolean',
            value: diff.value,
          }
        : {
            configId: diff.configId,
            launchTarget: selectedLaunchTarget,
            type: 'select',
            value: diff.value,
          },
    ).catch(onClientError);
  };

  return (
    <div className="relative shrink-0">
      {isVirtual && firstSend !== undefined && virtual?.id === firstSend.blobId ? (
        <div className="mb-2 space-y-2 rounded-md border px-3 py-2">
          <p className="text-sm text-warning" role="status">
            The first prompt may already have been sent.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              restoreFirstSend(undefined);
            }}
          >
            Restore to Composer
          </Button>
        </div>
      ) : null}
      {isVirtual || selectedLaunchTarget === undefined || selectedSessionId === undefined ? null : (
        <SendRecovery session={{ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId }} />
      )}
      {selectedSession?.configRestoreNotices?.map(notice => (
        <p className="mt-0 mb-2 text-sm text-warning" key={notice}>
          {notice}
        </p>
      ))}
      {harnessFailure !== undefined ? (
        <p className="mt-0 mb-2 text-sm text-destructive">{harnessFailure.message}</p>
      ) : null}
      {draftError === undefined ? null : (
        <p className="mt-0 mb-2 text-sm text-destructive" role="alert">
          {draftError}
        </p>
      )}
      <form className="flex flex-col" onSubmit={onSubmit}>
        <div className="-mb-2.5 mx-3 rounded-t-[14px] bg-muted px-3 pt-2 pb-3.5 text-xs text-muted-foreground">
          {isVirtual ? null : <HandoffNotices />}
          {planFilePath === undefined ? null : <PlanFileBanner path={planFilePath} />}
          <SessionActionsStrip
            aboveComposer={aboveComposer}
            onRequestHandoff={() => {
              setHandoffModalOpen(true);
            }}
          />
        </div>
        <div
          className={cn(
            COMPOSER_SURFACE_CLASS,
            'relative focus-within:border-ring',
            dragActive && 'outline-2 -outline-offset-2 outline-primary outline-dashed',
          )}
          onDragLeave={onDragLeave}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          <ComposerCommandMenu {...commandMenuProps} />
          <ComposerMentionMenu {...mentionMenuProps} />
          {queued === undefined ? null : (
            <div className="flex items-center gap-2 text-muted-foreground">
              <p className="grow truncate text-sm">
                Queued:{' '}
                {[
                  queued.draft.trim(),
                  queued.attachments.length > 0 ? `(${String(queued.attachments.length)} image(s))` : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              </p>
              <Button
                disabled={!canEdit}
                onClick={() => {
                  unqueueMessage().catch(onClientError);
                }}
                size="sm"
                variant="ghost"
              >
                Edit
              </Button>
            </div>
          )}
          <ComposerImageAttachments
            attachments={attachments}
            disabled={!canEdit}
            onRemove={id => {
              edit({ attachments: attachments.filter(attachment => attachment.id !== id) });
            }}
          />
          <ComposerPromptEditor
            availableCommands={availableCommands}
            commandMenu={keyHandlers}
            disabled={!canEdit}
            focusEndRef={focusComposerEndRef}
            key={isVirtual ? 'virtual' : (selectedSessionId ?? 'none')}
            menuAria={editorAria}
            onChange={onComposerChange}
            onPasteImages={attachFiles}
            onEscape={selectedSession?.pendingElicitation === undefined ? undefined : cancelElicitation}
            onSubmit={() => {
              submitDraft();
            }}
            placeholder={composerPlaceholder(selectedLaunchTarget, isVirtual)}
            syncCursorRef={syncCursorRef}
            value={draft}
          />
          <div className={COMPOSER_CHIP_ROW_CLASS}>
            <ConfigChipRow
              agent={{
                disabled: chromeLocked,
                interactive: isVirtual,
                onChange: launchTarget => {
                  setVirtualLaunchTarget(launchTarget).catch(() => undefined);
                },
                selectableLaunchTargets,
                unavailableReasons,
                usableLaunchTargets,
                value: selectedLaunchTarget,
              }}
              configDisabled={configControlsDisabled}
              configOptions={configOptions}
              onConfigChange={onConfigOptionChange}
              unavailableModelIds={unavailableModelIds}
            />
            <div className="grow" />
            <Button
              aria-label="Attach images"
              disabled={!canEdit}
              onClick={onAttachImages}
              size="icon-sm"
              variant="ghost"
            >
              <Paperclip aria-hidden />
            </Button>
            {isVirtual ? null : <UsagePopover usage={selectedSession?.usage} />}
            <SendButton onCancelPrompt={onCancelPrompt} onSubmitDraft={submitDraft} />
          </div>
        </div>
      </form>
      {!isVirtual && selectedLaunchTarget !== undefined && handoffSourceLocation !== undefined && handoffModalOpen ? (
        <Suspense fallback={null}>
          <HandoffModal
            getConfigOptionIndex={getConfigOptionIndex}
            key={`${selectedLaunchTarget}:${selectedSessionId ?? ''}`}
            onCancel={() => {
              setHandoffModalOpen(false);
            }}
            {...(handoffHubUnavailableReason === undefined
              ? {}
              : { hubUnavailableReason: handoffHubUnavailableReason })}
            onClientError={onClientError}
            onConfirm={choice => {
              if (selectedSessionId === undefined) {
                return;
              }
              setHandoffModalOpen(false);
              handoffSession({
                ...choice,
                sourceLaunchTarget: selectedLaunchTarget,
                sourceSessionId: selectedSessionId,
              }).catch(onClientError);
            }}
            open
            {...(planFilePath === undefined ? {} : { planFilePath })}
            replacesPendingRetry={handoffSource?.pending !== undefined}
            source={handoffSourceLocation}
            usableLaunchTargets={usableLaunchTargets}
            selectableLaunchTargets={selectableLaunchTargets}
            sourceLaunchTarget={selectedLaunchTarget}
            unavailableReasons={unavailableReasons}
          />
        </Suspense>
      ) : null}
    </div>
  );
});
