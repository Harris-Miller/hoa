import type { AvailableCommand } from '@lib/orchestration/harness/sessionUpdateReducer';

import { segmentText, splitChipSegments } from '../../chips/chipSegments.ts';

/** One editor node's worth of draft: its concatenated text is always the draft itself. */
export type ComposerPiece =
  | { readonly kind: 'command'; readonly value: string }
  | { readonly kind: 'linebreak' }
  | { readonly href: string; readonly kind: 'markdownLink'; readonly label: string }
  | { readonly kind: 'text'; readonly value: string };

export const composerPieceText = (piece: ComposerPiece): string =>
  piece.kind === 'linebreak' ? '\n' : segmentText(piece);

export const mergeAdjacentTextPieces = (pieces: readonly ComposerPiece[]): readonly ComposerPiece[] => {
  const merged: ComposerPiece[] = [];
  for (const piece of pieces) {
    const prev = merged.at(-1);
    if (piece.kind === 'text' && prev?.kind === 'text') {
      merged[merged.length - 1] = { kind: 'text', value: prev.value + piece.value };
    } else {
      merged.push(piece);
    }
  }
  return merged;
};

/**
 * Split a draft into editor pieces: chips (Command and Markdown Link) plus plain text and linebreaks.
 * Ordinary Markdown stays literal, unstyled text.
 */
export const buildComposerPieces = (
  text: string,
  availableCommands: readonly AvailableCommand[],
): readonly ComposerPiece[] => {
  const pieces: ComposerPiece[] = [];
  for (const segment of splitChipSegments(text, availableCommands)) {
    if (segment.kind === 'text') {
      segment.value.split('\n').forEach((line, index) => {
        if (index > 0) {
          pieces.push({ kind: 'linebreak' });
        }
        if (line.length > 0) {
          pieces.push({ kind: 'text', value: line });
        }
      });
    } else {
      pieces.push(segment);
    }
  }
  return mergeAdjacentTextPieces(pieces);
};

const pieceEqual = (left: ComposerPiece, right: ComposerPiece): boolean => {
  switch (left.kind) {
    case 'command': {
      return right.kind === 'command' && left.value === right.value;
    }
    case 'linebreak': {
      return right.kind === 'linebreak';
    }
    case 'markdownLink': {
      return right.kind === 'markdownLink' && left.label === right.label && left.href === right.href;
    }
    case 'text': {
      return right.kind === 'text' && left.value === right.value;
    }
  }
};

export const composerPiecesEqual = (left: readonly ComposerPiece[], right: readonly ComposerPiece[]): boolean => {
  const a = mergeAdjacentTextPieces(left);
  const b = mergeAdjacentTextPieces(right);
  return a.length === b.length && a.every((piece, index) => pieceEqual(piece, b[index]));
};
