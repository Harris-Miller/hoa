import { ForkFromHereButton } from './ForkFromHereButton.tsx';

const meta = { title: 'Components/ForkFromHereButton' };
export default meta;

/** Renders nothing without a Selected claude session that can fork; shown here for the wiring only. */
export const Unavailable = () => <ForkFromHereButton itemId="agent-1" />;
