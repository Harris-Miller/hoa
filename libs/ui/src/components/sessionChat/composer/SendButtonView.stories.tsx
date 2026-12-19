import { SendButtonView } from './SendButtonView.tsx';

const meta = { title: 'Prompt Composer/SendButtonView' };
export default meta;

const noop = () => undefined;

export const States = () => (
  <div className="flex flex-col items-start gap-3">
    {(['send', 'sendDisabled', 'sendPending', 'cancel'] as const).map(mode => (
      <div className="flex items-center gap-2" key={mode}>
        <SendButtonView midTurnSend="queue" mode={mode} onCancelPrompt={noop} onSubmitDraft={noop} />
      </div>
    ))}
  </div>
);

export const SteerWithQueue = () => (
  <div className="flex items-center gap-2">
    <SendButtonView midTurnSend="steer" mode="steer" onCancelPrompt={noop} onSubmitDraft={noop} />
  </div>
);

export const QueueWithSteer = () => (
  <div className="flex items-center gap-2">
    <SendButtonView midTurnSend="queue" mode="steer" onCancelPrompt={noop} onSubmitDraft={noop} />
  </div>
);
