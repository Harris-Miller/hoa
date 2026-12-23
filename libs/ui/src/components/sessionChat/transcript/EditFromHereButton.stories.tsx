import { EditFromHereButton } from './EditFromHereButton.tsx';

const meta = { title: 'Components/EditFromHereButton' };
export default meta;

/** Renders nothing without a rewindable cursor for the message; shown here for the wiring only. */
export const Unavailable = () => <EditFromHereButton itemId="user-1" />;
