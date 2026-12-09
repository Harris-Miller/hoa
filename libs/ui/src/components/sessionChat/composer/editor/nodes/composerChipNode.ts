import type { LexicalNode } from 'lexical';

import { $isComposerCommandNode, ComposerCommandNode } from './ComposerCommandNode.tsx';
import { $isComposerMarkdownLinkNode, ComposerMarkdownLinkNode } from './ComposerMarkdownLinkNode.tsx';

export const COMPOSER_NODES = [ComposerCommandNode, ComposerMarkdownLinkNode];

export const $isComposerChipNode = (
  node: LexicalNode | null | undefined,
): node is ComposerCommandNode | ComposerMarkdownLinkNode =>
  $isComposerCommandNode(node) || $isComposerMarkdownLinkNode(node);
