import type { Change, ChangeType } from './diff.ts';

// ---------------------------------------------------------------------------------------------
// Terminal

export interface TerminalFormatOptions {
  /** Whether to add ANSI color codes. The icons are included either way. */
  color: boolean;
}

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
} as const;

type Style = Exclude<keyof typeof ANSI, 'reset'>;
type Paint = (style: Style, text: string) => string;

const LABELS: Record<ChangeType, string> = {
  ADDED: 'Added',
  MODIFIED: 'Modified',
  REMOVED: 'Removed',
};

/**
 * Renders changes for a terminal, grouped by endpoint, followed by a summary line:
 *
 *     POST /users
 *       🟢 Added: parameter `username` (query)
 *       🔴 Removed: parameter `email` (query)
 *
 *     Summary: 1 addition, 1 removal, 1 breaking change.
 */
export function formatTerminal(changes: readonly Change[], options: TerminalFormatOptions): string {
  const paint: Paint = (style, text) => (options.color ? `${ANSI[style]}${text}${ANSI.reset}` : text);

  const groups = Map.groupBy(changes, (change) => `${change.method} ${change.path}`);
  const sections = Array.from(groups, ([endpoint, group]) =>
    [paint('bold', printable(endpoint)), ...group.map((change) => formatChange(change, paint))].join('\n'),
  );

  return `${[...sections, formatSummary(changes, paint)].join('\n\n')}\n`;
}

function formatChange(change: Change, paint: Paint): string {
  const { icon, style } = appearanceOf(change);
  return `  ${icon} ${paint(style, `${LABELS[change.type]}:`)} ${printable(change.details)}`;
}

/** Breaking changes are red whatever their type (removals always are); otherwise by type. */
function appearanceOf(change: Change): { icon: string; style: Style } {
  if (change.breaking || change.type === 'REMOVED') return { icon: '🔴', style: 'red' };
  if (change.type === 'MODIFIED') return { icon: '🟡', style: 'yellow' };
  return { icon: '🟢', style: 'green' };
}

/** Modifications are only listed when there are some. */
function formatSummary(changes: readonly Change[], paint: Paint): string {
  const count = (type: ChangeType): number => changes.filter((change) => change.type === type).length;
  const modified = count('MODIFIED');
  const breaking = changes.filter((change) => change.breaking).length;
  const breakingText = plural(breaking, 'breaking change');

  const parts = [
    plural(count('ADDED'), 'addition'),
    ...(modified > 0 ? [plural(modified, 'modification')] : []),
    plural(count('REMOVED'), 'removal'),
    breaking > 0 ? paint('red', breakingText) : breakingText,
  ];
  return `${paint('bold', 'Summary:')} ${parts.join(', ')}.`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------------------------------------
// Markdown

interface Section {
  heading: string;
  includes: (change: Change) => boolean;
  /** Whether each bullet says how the item changed, because the heading doesn't. */
  withVerb: boolean;
}

/**
 * The sections overlap: a breaking removal is listed under both Breaking Changes and Removals.
 * Non-breaking modifications would need a section of their own, but the diff doesn't produce
 * any yet.
 */
const SECTIONS: readonly Section[] = [
  { heading: '## 🚨 Breaking Changes', includes: (change) => change.breaking, withVerb: true },
  { heading: '## 🆕 Additions', includes: (change) => change.type === 'ADDED', withVerb: false },
  { heading: '## 🗑️ Removals', includes: (change) => change.type === 'REMOVED', withVerb: false },
];

/** Modification details already say what changed, e.g. "… is now required". */
const VERBS: Record<ChangeType, string> = { ADDED: 'added ', MODIFIED: '', REMOVED: 'removed ' };

/**
 * Renders changes as a Markdown document with a section for each kind of change. Empty
 * sections are left out:
 *
 *     ## 🚨 Breaking Changes
 *
 *     - `POST /users`: removed parameter `email` (query)
 *
 *     ## 🆕 Additions
 *
 *     - `POST /users`: parameter `username` (query)
 *
 *     ## 🗑️ Removals
 *
 *     - `POST /users`: parameter `email` (query)
 */
export function formatMarkdown(changes: readonly Change[]): string {
  const sections = SECTIONS.flatMap(({ heading, includes, withVerb }) => {
    const bullets = changes
      .filter(includes)
      .map((change) => {
        const verb = withVerb ? VERBS[change.type] : '';
        return `- ${endpointCode(change)}: ${verb}${markdownText(change.details)}`;
      });
    return bullets.length > 0 ? [`${heading}\n\n${bullets.join('\n')}`] : [];
  });

  return `${sections.length > 0 ? sections.join('\n\n') : 'No changes.'}\n`;
}

/** The endpoint as inline code, e.g. `POST /users`. */
function endpointCode(change: Change): string {
  return `\`${printable(`${change.method} ${change.path}`).replaceAll('`', "'")}\``;
}

/**
 * Escapes Markdown syntax in details so that text from the spec can't add links, HTML or
 * formatting. Code spans are left alone, since Markdown shows their contents literally.
 */
function markdownText(details: string): string {
  return printable(details)
    .split('`')
    .map((part, index) => (index % 2 === 0 ? part.replace(/[\\*_[\]<>&]/g, '\\$&') : part))
    .join('`');
}

// ---------------------------------------------------------------------------------------------
// Shared

/**
 * Text from a spec is untrusted, so control characters are replaced with spaces before it is
 * output. Otherwise a spec could embed escape sequences that a terminal would act on, or line
 * breaks that would break the Markdown structure.
 */
function printable(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');
}
