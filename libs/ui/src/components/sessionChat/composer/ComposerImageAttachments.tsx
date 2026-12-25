import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
/** Horizontal thumbnail strip for composer image attachments (click opens in the Host editor, or a lightbox when unsupported; hover-X removes). */
import { useState } from 'react';
import type { FC } from 'react';

import { ImageLightbox } from '../../ImageLightbox.tsx';
import { chatLinkHandlers, useChatLinkProps, useOpenFileSupport } from '../useChatLinkProps.ts';
import { AttachmentTileView } from './AttachmentTileView.tsx';

const AttachmentTile: FC<{
  readonly attachment: ComposerImageAttachment;
  readonly disabled: boolean;
  readonly onRemove: (id: string) => void;
}> = ({ attachment, disabled, onRemove }) => {
  const useLightbox = useOpenFileSupport() === 'unsupported' || attachment.uri === undefined;
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const hostLinkProps = useChatLinkProps(attachment.uri ?? '');
  const linkProps = useLightbox
    ? chatLinkHandlers(() => {
        setLightboxOpen(true);
      })
    : hostLinkProps;
  return (
    <>
      <AttachmentTileView
        disabled={disabled}
        {...(linkProps === undefined ? {} : { linkProps })}
        name={attachment.name}
        onRemove={() => {
          onRemove(attachment.id);
        }}
        previewDataUrl={attachment.previewDataUrl}
      />
      {useLightbox && (
        <ImageLightbox
          name={attachment.name}
          onClose={() => {
            setLightboxOpen(false);
          }}
          open={lightboxOpen}
          src={attachment.previewDataUrl}
        />
      )}
    </>
  );
};

export const ComposerImageAttachments: FC<{
  readonly attachments: readonly ComposerImageAttachment[];
  readonly disabled?: boolean;
  readonly onRemove: (id: string) => void;
}> = ({ attachments, disabled = false, onRemove }) => {
  if (attachments.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap gap-2 pb-1">
      {attachments.map(attachment => (
        <AttachmentTile attachment={attachment} disabled={disabled} key={attachment.id} onRemove={onRemove} />
      ))}
    </div>
  );
};
