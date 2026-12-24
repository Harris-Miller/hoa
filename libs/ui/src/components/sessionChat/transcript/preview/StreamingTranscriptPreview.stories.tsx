import { streamScript } from './streamingPreviewScripts.ts';
import { StreamingTranscriptPreview } from './StreamingTranscriptPreview.tsx';

const meta = { parameters: { layout: 'fullscreen' }, title: 'Chat/Streaming transcript preview' };
export default meta;

/** Step through a turn: incomplete Markdown, a tool call between text, then completion. */
export const Turn = () => <StreamingTranscriptPreview script={streamScript('turn')} />;

/** Cancelling mid-stream keeps the text streamed so far. */
export const Cancelled = () => <StreamingTranscriptPreview script={streamScript('cancelled')} />;

/** A permission request arrives after the text the Agent had already sent; the user allows it and the turn completes. */
export const PermissionAfterText = () => <StreamingTranscriptPreview script={streamScript('permission')} />;

/** 201 earlier items and a long reply, for scrolling, text selection and Work region state. */
export const LongHistory = () => <StreamingTranscriptPreview script={streamScript('long-history')} />;
