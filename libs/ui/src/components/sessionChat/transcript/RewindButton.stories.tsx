import { RewindButton } from './RewindButton.tsx';

const meta = { title: 'Components/RewindButton' };
export default meta;

/** Renders nothing without a rewindable cursor for the message; shown here for the wiring only. */
export const Unavailable = () => <RewindButton itemId="user-1" />;
