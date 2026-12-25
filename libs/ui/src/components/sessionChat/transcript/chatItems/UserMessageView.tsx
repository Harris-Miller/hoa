import { useAtomValue } from '@effect/atom-react';
import type { AvailableCommand, UserMessageImageRef } from '@lib/orchestration/harness/sessionUpdateReducer';
import { prepareChatMarkdownText } from '@lib/orchestration/harness/stripEmbeddedContextBlocks';
import { cn } from 'cn';
import { ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ClipboardEventHandler, FC } from 'react';

import { Bubble, BubbleContent } from '#ui/bubble';
import { Message, MessageContent, MessageFooter } from '#ui/message';

import { chatMarkdownRendererModeAtom } from '../../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { loadFileUriThumbnail } from '../../../../host/loadFileUriThumbnail.ts';
import {
  base64ImageFromDataUrl,
  classifyChatLinkHref,
  openChatImageData,
  openChatLink,
} from '../../../../host/openChatLink.ts';
import { hostRunPromise, hostRuntime } from '../../../../hostRuntime.ts';
import { ImageLightbox } from '../../../ImageLightbox.tsx';
import { ChipContent } from '../../chips/ChipContent.tsx';
import { segmentText, splitChipSegments } from '../../chips/chipSegments.ts';
import { chatLinkHandlers, useChatLinkProps, useOpenFileSupport } from '../../useChatLinkProps.ts';
import { CopyMessageButton } from '../CopyMessageButton.tsx';
import { EditFromHereButton } from '../EditFromHereButton.tsx';
import { ChatMarkdown } from '../markdown/ChatMarkdown.tsx';
import { escapeMarkdownBlockMarkers, hasInlineMarkdown } from '../markdown/escapeMarkdownBlockMarkers.ts';
import type { ChatItemOf } from './chatItemOf.ts';
import { chipSegmentsMarkdown, clipboardTextFromSelectionInRoot } from './userMessageClipboard.ts';

const thumbBoxClass = 'flex size-[72px] items-center justify-center overflow-hidden rounded-md bg-muted';

const BrokenImagePlaceholder: FC<{ readonly label: string }> = ({ label }) => (
  <div aria-label={label} className={thumbBoxClass} role="img">
    <ImageOff aria-hidden className="size-7 text-muted-foreground/60" />
  </div>
);

export const TranscriptImageTile: FC<{ readonly image: UserMessageImageRef; readonly index: number }> = ({
  image,
  index,
}) => {
  const support = useOpenFileSupport();
  const label = image.name ?? `Image ${String(index + 1)}`;
  const { previewDataUrl, uri } = image;
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [hydratedSrc, setHydratedSrc] = useState<string | undefined>(undefined);
  const src = previewDataUrl ?? (uri?.startsWith('data:') === true ? uri : undefined) ?? hydratedSrc;

  useEffect(() => {
    if (previewDataUrl !== undefined) {
      return;
    }
    if (uri === undefined) {
      return;
    }
    if (uri.startsWith('data:')) {
      return;
    }
    if (!uri.startsWith('file://')) {
      return;
    }
    let cancelled = false;
    hostRuntime
      .runPromise(loadFileUriThumbnail(uri))
      .then(dataUrl => {
        if (!cancelled) {
          setHydratedSrc(dataUrl);
        }
      })
      .catch(() => {
        /* leave hydratedSrc undefined → broken placeholder */
      });
    return () => {
      cancelled = true;
    };
  }, [previewDataUrl, uri]);

  const tile =
    src !== undefined ? (
      <img alt={label} className={cn(thumbBoxClass, 'block object-cover')} src={src} />
    ) : (
      <BrokenImagePlaceholder label={`Broken image: ${label}`} />
    );
  const useLightbox = support === 'unsupported' && src !== undefined;
  const onOpen = (): (() => void) | undefined => {
    if (useLightbox) {
      return () => {
        setLightboxOpen(true);
      };
    }
    const openSupported = support === 'supported';
    const link = uri === undefined ? { kind: 'inert' as const } : classifyChatLinkHref(uri, openSupported);
    const imageData = openSupported && src !== undefined ? base64ImageFromDataUrl(src) : undefined;
    const openEffect =
      link.kind === 'file' ? openChatLink(link) : imageData === undefined ? undefined : openChatImageData(imageData);
    if (openEffect === undefined) return undefined;
    return () => {
      hostRunPromise(openEffect).catch(() => undefined);
    };
  };
  const open = onOpen();
  if (open === undefined) return tile;
  return (
    <>
      <div {...chatLinkHandlers(open)} className="cursor-pointer">
        {tile}
      </div>
      {useLightbox && (
        <ImageLightbox
          name={label}
          onClose={() => {
            setLightboxOpen(false);
          }}
          open={lightboxOpen}
          src={src}
        />
      )}
    </>
  );
};

const TranscriptImageStrip: FC<{ readonly images: readonly UserMessageImageRef[] }> = ({ images }) => (
  <div className="flex flex-wrap gap-2">
    {images.map((image, index) => (
      <TranscriptImageTile image={image} index={index} key={`${image.uri ?? image.name ?? 'img'}-${String(index)}`} />
    ))}
  </div>
);

/** Inline markdown fragment: the prose block collapses into the surrounding line. */
const USER_FRAGMENT_MARKDOWN_CLASS =
  'inline! text-[length:inherit]! leading-[inherit]! min-[48rem]:text-[length:inherit]! [&_p]:inline [&_p]:m-0';

const CHIP_CLASS = 'max-w-full select-text whitespace-normal [overflow-wrap:anywhere]';

/** Transcript chips must be selectable so copy includes them; composer keeps userSelect: none. */
type TranscriptChipProps = {
  readonly copyText: string;
  readonly label: string;
  readonly testId: string;
} & ({ readonly href?: string; readonly kind: 'markdownLink' } | { readonly kind: 'command' });

const TranscriptChip: FC<TranscriptChipProps> = props => {
  const { copyText, testId } = props;
  const linkProps = useChatLinkProps(props.kind === 'markdownLink' ? (props.href ?? '') : '');
  return (
    <span
      className={cn('inline', linkProps && 'cursor-pointer')}
      data-copy-text={copyText}
      data-testid={testId}
      {...linkProps}
    >
      {props.kind === 'command' ? (
        <ChipContent kind="command" label={props.label} className={CHIP_CLASS} />
      ) : (
        <ChipContent href={props.href} kind="markdownLink" label={props.label} className={CHIP_CLASS} />
      )}
    </span>
  );
};

const onUserMessageCopy: ClipboardEventHandler<HTMLElement> = event => {
  const text = clipboardTextFromSelectionInRoot(event.currentTarget);
  if (text === null) {
    return;
  }
  event.preventDefault();
  event.clipboardData.setData('text/plain', text);
};

/** Keep edge whitespace outside ChatMarkdown — react-markdown trims it from <p> text. */
const UserTextFragment: FC<{ text: string }> = ({ text }) => {
  const leading = /^(\s*)/.exec(text)?.[1] ?? '';
  if (leading.length === text.length) {
    return text;
  }
  const trailing = /(\s*)$/.exec(text)?.[1] ?? '';
  const middle = text.slice(leading.length, text.length - trailing.length);
  // Plain text must stay a text node (same line metrics as chips). ChatMarkdown's inline <p>
  // wrapper shifts the baseline and makes neighboring chips look high/low.
  if (middle.length === 0 || !hasInlineMarkdown(middle)) {
    return text;
  }
  return (
    <>
      {leading.length > 0 ? leading : null}
      <ChatMarkdown className={USER_FRAGMENT_MARKDOWN_CLASS} text={escapeMarkdownBlockMarkers(middle)} />
      {trailing.length > 0 ? trailing : null}
    </>
  );
};

export const UserMessageView: FC<{
  readonly availableCommands: readonly AvailableCommand[];
  readonly item: ChatItemOf<'user_message'>;
}> = ({ availableCommands, item }) => {
  const { images, text } = item;
  const renderer = useAtomValue(chatMarkdownRendererModeAtom);
  const steering = item.steering === true;
  const prepared = prepareChatMarkdownText(text);
  const segments = splitChipSegments(prepared, availableCommands);
  const markdown = chipSegmentsMarkdown(segments);
  const hasText = markdown.trim().length > 0;
  const hasImages = images !== undefined && images.length > 0;
  // A message that was only hidden blocks (e.g. a Subagent report) is hidden whole, steering or not.
  const onlyHiddenBlocks = text.trim().length > 0 && !hasText;
  if (!hasText && !hasImages && (!steering || onlyHiddenBlocks)) {
    return null;
  }
  return (
    <li className="py-2">
      <Message align="end">
        <MessageContent className="group/copy max-w-[min(85%,42rem)] items-end">
          <Bubble align="end" variant="muted">
            {/* `!` beats the Bubble `muted` variant's child-selector background. */}
            <BubbleContent className="flex flex-col gap-2 bg-user-message! px-3.5 py-2.5">
              {steering ? (
                <span className="text-xs text-muted-foreground" data-testid="transcript-steering-label">
                  Steering
                </span>
              ) : null}
              {hasImages ? <TranscriptImageStrip images={images} /> : null}
              {!hasText ? null : renderer === 'tanstack' ? (
                // Standard Markdown, no chips or pills; its blocks are real elements, so the browser's own copy
                // keeps their line breaks (the chip-aware copy handler below would join them without any).
                <div className="wrap-anywhere">
                  <ChatMarkdown text={prepared} />
                </div>
              ) : (
                <div
                  className="hoa-editor-text text-sm leading-[1.6] wrap-anywhere whitespace-pre-wrap"
                  onCopy={onUserMessageCopy}
                >
                  {segments.map((segment, index) => {
                    const key = `${segment.kind}-${String(index)}`;
                    const copyText = segmentText(segment);
                    if (segment.kind === 'command') {
                      return (
                        <TranscriptChip
                          copyText={copyText}
                          key={key}
                          kind="command"
                          label={segment.value}
                          testId="transcript-command-chip"
                        />
                      );
                    }
                    if (segment.kind === 'markdownLink') {
                      return (
                        <TranscriptChip
                          copyText={copyText}
                          href={segment.href}
                          key={key}
                          kind="markdownLink"
                          label={segment.label}
                          testId="transcript-markdown-link-chip"
                        />
                      );
                    }
                    return <UserTextFragment key={key} text={segment.value} />;
                  })}
                </div>
              )}
            </BubbleContent>
          </Bubble>
          {hasText || hasImages ? (
            <MessageFooter className="px-0">
              {hasText ? <CopyMessageButton getText={() => markdown} /> : null}
              <EditFromHereButton itemId={item.id} />
            </MessageFooter>
          ) : null}
        </MessageContent>
      </Message>
    </li>
  );
};
