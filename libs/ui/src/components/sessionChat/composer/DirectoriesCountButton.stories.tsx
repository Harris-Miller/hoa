import { DirectoriesCountButton } from './DirectoriesCountButton.tsx';

const meta = { title: 'Prompt Composer/DirectoriesCountButton' };
export default meta;

export const States = () => (
  <div className="flex gap-2">
    <DirectoriesCountButton label="+2 directories" onClick={() => undefined} />
    <DirectoriesCountButton disabledReason="Session is busy" label="+2 directories" onClick={() => undefined} />
  </div>
);
