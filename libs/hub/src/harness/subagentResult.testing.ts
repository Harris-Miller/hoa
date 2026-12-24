/** Test fixture: the legacy `<subagent …>` element (the Subagent result before it became JSON), for replay tests. */
import type { SubagentResult } from './subagentResult.ts';

const ESCAPES: readonly (readonly [string, string])[] = [
  ['&', '&amp;'],
  ['"', '&quot;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
];

const escapeAttribute = (value: string): string =>
  ESCAPES.reduce((text, [raw, escaped]) => text.replaceAll(raw, escaped), value);

// A closing tag in the body is escaped (`<\/subagent`; an existing one gains a backslash) so it cannot end the element.
const escapeBody = (body: string): string => body.replaceAll(/<(\\*)\/subagent/g, '<$1\\/subagent');

export const buildLegacySubagentResult = (result: SubagentResult): string => {
  const attributes = Object.entries({
    id: result.id,
    status: result.status,
    launchTarget: result.launchTarget,
    description: result.description,
    config: JSON.stringify(result.config),
    task: result.task,
  })
    .map(([name, value]) => `${name}="${escapeAttribute(value)}"`)
    .join(' ');
  return result.body === '' && result.status === 'running'
    ? `<subagent ${attributes} />`
    : `<subagent ${attributes}>\n${escapeBody(result.body)}\n</subagent>`;
};
