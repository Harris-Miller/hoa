import { AttachmentTileView } from './AttachmentTileView.tsx';

const meta = { title: 'Prompt Composer/AttachmentTileView' };
export default meta;

const PIXEL =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56"><rect width="56" height="56" fill="%236366f1"/></svg>';

export const States = () => (
  <div className="flex gap-2">
    <AttachmentTileView disabled={false} name="shot.png" onRemove={() => undefined} previewDataUrl={PIXEL} />
    <AttachmentTileView
      disabled={false}
      linkProps={{ onClick: () => undefined, onKeyDown: () => undefined, role: 'link', tabIndex: 0 }}
      name="clickable.png"
      onRemove={() => undefined}
      previewDataUrl={PIXEL}
    />
    <AttachmentTileView disabled name="locked.png" onRemove={() => undefined} previewDataUrl={PIXEL} />
  </div>
);
