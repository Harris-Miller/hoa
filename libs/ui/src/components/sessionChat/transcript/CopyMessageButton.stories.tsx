import { CopyMessageButton } from './CopyMessageButton.tsx';

const meta = { title: 'Components/CopyMessageButton' };
export default meta;

export const Default = () => <CopyMessageButton getText={() => 'Copied text'} />;
