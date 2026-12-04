import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

import { Command, Option } from 'commander';

import { diffPaths, type Change } from './diff.ts';
import { formatTerminal } from './formatter.ts';
import { loadSpec } from './load-spec.ts';

interface CliOptions {
  format: 'markdown' | 'terminal';
  out?: string;
}

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

/** Parses `argv` (in `process.argv` form) and runs the oas-diff command. */
export async function run(argv: readonly string[] = process.argv): Promise<void> {
  const program = new Command('oas-diff');

  // Matches the format of commander's own errors ("error: ...") and exits with code 1.
  const fail = (message: string, cause: unknown): never =>
    program.error(`error: ${message}: ${cause instanceof Error ? cause.message : String(cause)}`);

  program
    .description(
      'Compare two OpenAPI v3 specs (JSON or YAML) and generate a human-readable changelog.',
    )
    .usage('<old-spec> <new-spec> [options]')
    .version(version)
    .argument('<old-spec>', 'path to the original spec')
    .argument('<new-spec>', 'path to the updated spec')
    .addOption(
      new Option('-f, --format <format>', 'output format')
        .choices(['markdown', 'terminal'])
        .default('terminal'),
    )
    .option('-o, --out <file>', 'write the output to a file instead of stdout')
    .addHelpText(
      'after',
      `
Examples:
  $ oas-diff old.yaml new.yaml
  $ oas-diff old.json new.json --format markdown --out CHANGELOG.md`,
    )
    .action(async (oldPath: string, newPath: string, options: CliOptions) => {
      const [oldSpec, newSpec] = await Promise.all([
        loadSpec(oldPath).catch((error: unknown) =>
          fail(`could not load old spec "${oldPath}"`, error),
        ),
        loadSpec(newPath).catch((error: unknown) =>
          fail(`could not load new spec "${newPath}"`, error),
        ),
      ]);

      const output = render(diffPaths(oldSpec, newSpec), options);

      if (options.out === undefined) {
        process.stdout.write(output);
      } else {
        const outFile = options.out;
        await writeFile(outFile, output, 'utf8').catch((error: unknown) =>
          fail(`could not write "${outFile}"`, error),
        );
      }
    });

  await program.parseAsync(argv);
}

function render(changes: Change[], options: CliOptions): string {
  switch (options.format) {
    case 'terminal':
      // Never write color codes into an --out file.
      return formatTerminal(changes, { color: options.out === undefined && stdoutSupportsColor() });
    case 'markdown':
      // TODO: add a markdown formatter. Until then, print the raw changes as JSON.
      return `${JSON.stringify(changes, null, 2)}\n`;
  }
}

/**
 * FORCE_COLOR turns colors on even when stdout is piped. Otherwise colors are used only on a
 * terminal that supports them; Node's hasColors() also honors NO_COLOR and TERM=dumb.
 */
function stdoutSupportsColor(): boolean {
  const force = process.env.FORCE_COLOR;
  if (force !== undefined) return force !== '0' && force !== 'false';
  return process.stdout.isTTY === true && process.stdout.hasColors();
}
