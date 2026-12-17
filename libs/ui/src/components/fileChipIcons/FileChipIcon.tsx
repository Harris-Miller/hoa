/** MUI-free theme-aware file/folder/link icon (Tailwind). The MUI `FileChipIconView` stays for the composer (#659). */
import { useAtomValue } from '@effect/atom-react';
import type { FC } from 'react';

import { cn } from '#ui/hoa/cn';

import { themeAtom } from '../../atoms/boundHarnessAtoms.ts';
import type { FdListingEntry } from '../../host/fdListing.ts';
import { listingBasename } from '../../host/fdListing.ts';
import { resolveFileChipIcon } from './resolveFileChipIcon.ts';

export const FileChipIcon: FC<{ readonly className?: string; readonly href?: string; readonly label: string }> = ({
  className,
  href,
  label,
}) => {
  const themeId = useAtomValue(themeAtom);
  const icon = resolveFileChipIcon({ href, label }, themeId);
  const classes = cn('inline-block size-4 shrink-0 align-middle', className);
  if (icon.kind === 'lucide') {
    return <icon.Icon aria-hidden className={classes} />;
  }
  return <img alt="" className={classes} src={icon.url} />;
};

/** Icon for a cached `@` FS listing entry (dirs keep trailing `/` for folder glyph). */
export const ListingEntryGlyph: FC<{ readonly className?: string; readonly entry: FdListingEntry }> = ({
  className,
  entry,
}) => <FileChipIcon className={className} href={entry.path} label={`@${listingBasename(entry.path)}`} />;
