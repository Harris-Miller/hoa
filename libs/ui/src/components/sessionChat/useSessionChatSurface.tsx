/**
 * The chat surface for the Selected target: the Composer model (draft, Composer action, edit / attach images / submit /
 * Prompt turn cancel) plus transcript, Config rows, provider picker data and Fork / Handoff gates.
 */
import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { createContext, useCallback, useContext, useMemo } from 'react';
import type { FC, ReactNode } from 'react';

import {
  configOptionIndexByLaunchTargetAtom,
  selectedAtom,
  selectedBackendHarnessCanForkAtom,
  selectedSessionAtom,
  selectedSessionIdAtom,
} from '../../atoms/backendState.atoms.ts';
import {
  attachComposerImagesAtomFn,
  cancelPromptAtomFn,
  editComposerAtomFn,
  forkSessionAtMessageAtomFn,
  forkSessionAtomFn,
  launchTargetAvailabilityAtom,
  setVirtualLaunchTargetAtomFn,
  submitComposerAtomFn,
  unqueueComposerAtomFn,
} from '../../atoms/boundHarnessAtoms.ts';
import { composerAtom } from '../../atoms/composer.atoms.ts';
import { hubAvailabilityAtom, sessionHubStatusesAtom } from '../../atoms/hub.atoms.ts';
import type { MidTurnSend } from '../../atoms/userSettings/userSettings.atoms.ts';
import { modelPickerPrefsAtom } from '../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { useSelectedSessionFsListing } from '../../atoms/useSelectedSessionFsListing.ts';
import { virtualSessionAtom } from '../../atoms/virtualSession.atoms.ts';
import type { SessionConfiguration } from '../../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import { effectiveVirtualValues, optionsWithValues, rowForModel } from '../../host/configOptionIndexUi.ts';
import type { ConfigOptionValues } from '../../host/configProbe.ts';
import type { ForkPoint } from '../../host/forkPoint.ts';
import { hubUnavailableReason } from '../../host/hubSessions.ts';

/** Stable empty configuration, so memoized consumers do not re-run before the agent reports one. */
const EMPTY_CONFIGURATION: SessionConfiguration = [];
/** Stable empty Virtual blob values. */
const EMPTY_VALUES: ConfigOptionValues = {};

const useSessionChatSurfaceValue = (onClientError: (error: unknown) => void) => {
  const composer = useAtomValue(composerAtom);
  const isVirtual = useAtomValue(selectedAtom)?._tag === 'Virtual';
  const virtualSession = useAtomValue(virtualSessionAtom);
  const selectedSessionId = useAtomValue(selectedSessionIdAtom);
  const selectedSession = useAtomValue(selectedSessionAtom);
  const agentCanFork = useAtomValue(selectedBackendHarnessCanForkAtom);
  const { sessionCwd } = useSelectedSessionFsListing();
  const {
    reasons: unavailableReasons,
    selectable: selectableLaunchTargets,
    usable: usableLaunchTargets,
  } = useAtomValue(launchTargetAvailabilityAtom);
  const hubAvailability = useAtomValue(hubAvailabilityAtom);
  const sessionHubStatuses = useAtomValue(sessionHubStatusesAtom);
  const configOptionIndexes = useAtomValue(configOptionIndexByLaunchTargetAtom);
  const edit = useAtomSet(editComposerAtomFn);
  const attachImages = useAtomSet(attachComposerImagesAtomFn, { mode: 'promise' });
  const submitComposer = useAtomSet(submitComposerAtomFn, { mode: 'promise' });
  const unqueue = useAtomSet(unqueueComposerAtomFn, { mode: 'promise' });
  const cancelPrompt = useAtomSet(cancelPromptAtomFn, { mode: 'promise' });
  const setVirtualLaunchTarget = useAtomSet(setVirtualLaunchTargetAtomFn, { mode: 'promise' });
  const forkSession = useAtomSet(forkSessionAtomFn, { mode: 'promise' });
  const forkSessionAtMessage = useAtomSet(forkSessionAtMessageAtomFn, { mode: 'promise' });

  const getConfigOptionIndex = useCallback(
    (launchTarget: AgentLaunchTarget) => configOptionIndexes[launchTarget],
    [configOptionIndexes],
  );

  const { target } = composer;
  const selectedLaunchTarget = target?.launchTarget;

  /** `mode` overrides the `midTurnSend` setting for this submit. */
  const submit = useCallback((mode?: MidTurnSend) => submitComposer(mode), [submitComposer]);
  const unqueueMessage = useCallback(() => unqueue(undefined), [unqueue]);
  const cancelPromptTurn = useCallback((): Promise<unknown> | undefined => {
    if (target?._tag !== 'Session' || target.launchTarget === undefined || composer.action._tag !== 'CancelTurn') {
      return undefined;
    }
    return cancelPrompt({ launchTarget: target.launchTarget, sessionId: target.sessionId });
  }, [cancelPrompt, composer.action._tag, target]);

  const chatItems = useMemo(
    () =>
      isVirtual
        ? virtualSession?.requestError === undefined
          ? []
          : [virtualSession.requestError]
        : (selectedSession?.transcript.items ?? []),
    [isVirtual, virtualSession?.requestError, selectedSession?.transcript],
  );
  const virtualConfigIndex =
    isVirtual && selectedLaunchTarget !== undefined ? getConfigOptionIndex(selectedLaunchTarget) : undefined;
  const virtualPrefs = useAtomValue(modelPickerPrefsAtom(selectedLaunchTarget));
  const virtualBlobValues = virtualSession?.configValues ?? EMPTY_VALUES;
  const sessionConfiguration = selectedSession?.configuration ?? EMPTY_CONFIGURATION;
  // Recommended values fill what the Virtual blob leaves unset (same values Materialize sends).
  const configOptions = useMemo(() => {
    if (!isVirtual) {
      return sessionConfiguration;
    }
    const values = effectiveVirtualValues(virtualConfigIndex, virtualPrefs, virtualBlobValues);
    return optionsWithValues(
      rowForModel(virtualConfigIndex, typeof values.model === 'string' ? values.model : undefined),
      values,
    );
  }, [isVirtual, sessionConfiguration, virtualBlobValues, virtualConfigIndex, virtualPrefs]);
  const hasTranscriptMessage = chatItems.some(
    item => item.kind === 'user_message' || item.kind === 'agent_message' || item.kind === 'agent_thought',
  );
  const hubReason =
    selectedLaunchTarget === undefined || selectedSessionId === undefined
      ? undefined
      : hubUnavailableReason(hubAvailability, sessionHubStatuses, selectedLaunchTarget, selectedSessionId);
  const canHandoffBase =
    !isVirtual &&
    composer.controlsEnabled &&
    selectedLaunchTarget !== undefined &&
    selectedSessionId !== undefined &&
    hasTranscriptMessage &&
    sessionCwd !== undefined &&
    hubReason === undefined;
  const canForkBase =
    !isVirtual &&
    composer.controlsEnabled &&
    selectedLaunchTarget !== undefined &&
    selectedSessionId !== undefined &&
    sessionCwd !== undefined &&
    agentCanFork;
  const busyReason = composer.controlsEnabled ? undefined : 'Unavailable while a turn or handoff is running';
  const forkUnavailableReason = canForkBase
    ? undefined
    : selectedSessionId === undefined || selectedLaunchTarget === undefined
      ? 'No active session'
      : !agentCanFork
        ? 'Agent cannot fork sessions'
        : (busyReason ?? 'Session has no working directory');
  const handoffUnavailableReason = canHandoffBase
    ? undefined
    : (hubReason ??
      busyReason ??
      (hasTranscriptMessage ? 'Session has no working directory' : 'Needs a message in the chat'));

  const requestFork = useCallback(
    (directories?: readonly string[], atMessage?: ForkPoint): Promise<unknown> | undefined => {
      if (
        selectedLaunchTarget === undefined ||
        selectedSessionId === undefined ||
        sessionCwd === undefined ||
        !canForkBase
      ) {
        return undefined;
      }
      const base = {
        cwd: sessionCwd,
        ...(directories === undefined ? {} : { directories }),
        launchTarget: selectedLaunchTarget,
        sessionId: selectedSessionId,
      };
      return atMessage === undefined ? forkSession(base) : forkSessionAtMessage({ ...base, atMessage });
    },
    [canForkBase, forkSession, forkSessionAtMessage, selectedLaunchTarget, selectedSessionId, sessionCwd],
  );

  return {
    attachImages,
    canForkBase,
    canHandoffBase,
    chatItems,
    composer,
    configOptions,
    edit,
    forkUnavailableReason,
    getConfigOptionIndex,
    handoffHubUnavailableReason: hubReason,
    handoffUnavailableReason,
    isVirtual,
    onClientError,
    requestFork,
    selectableLaunchTargets,
    selectedLaunchTarget,
    selectedSession,
    selectedSessionId,
    setVirtualLaunchTarget,
    cancelPromptTurn,
    submit,
    unavailableReasons,
    unqueueMessage,
    usableLaunchTargets,
  };
};

type SessionChatSurface = ReturnType<typeof useSessionChatSurfaceValue>;

const SessionChatSurfaceContext = createContext<SessionChatSurface | null>(null);

/** Fork gate and action only: unlike the full surface it does not change per streamed chunk (no `chatItems`). */
type ForkSurface = Pick<
  SessionChatSurface,
  'canForkBase' | 'forkUnavailableReason' | 'onClientError' | 'requestFork' | 'selectedLaunchTarget'
>;

const ForkSurfaceContext = createContext<ForkSurface | null>(null);

/** Computes the chat surface once per render; consumers read it via `useSessionChatSurface`. */
export const SessionChatSurfaceProvider: FC<{
  readonly children: ReactNode;
  readonly onClientError: (error: unknown) => void;
}> = ({ children, onClientError }) => {
  const value = useSessionChatSurfaceValue(onClientError);
  // oxlint-disable-next-line react-hooks/exhaustive-deps, react/use-memo -- memoized over every field of `value`
  const memo = useMemo(() => value, Object.values(value));
  const { canForkBase, forkUnavailableReason, requestFork, selectedLaunchTarget } = value;
  const fork = useMemo(
    () => ({ canForkBase, forkUnavailableReason, onClientError, requestFork, selectedLaunchTarget }),
    [canForkBase, forkUnavailableReason, onClientError, requestFork, selectedLaunchTarget],
  );
  return (
    <SessionChatSurfaceContext.Provider value={memo}>
      <ForkSurfaceContext.Provider value={fork}>{children}</ForkSurfaceContext.Provider>
    </SessionChatSurfaceContext.Provider>
  );
};

export const useForkSurface = (): ForkSurface => {
  const value = useContext(ForkSurfaceContext);
  if (value === null) {
    throw new Error('useForkSurface must be used within a SessionChatSurfaceProvider');
  }
  return value;
};

export const useSessionChatSurface = (): SessionChatSurface => {
  const value = useContext(SessionChatSurfaceContext);
  if (value === null) {
    throw new Error('useSessionChatSurface must be used within a SessionChatSurfaceProvider');
  }
  return value;
};
