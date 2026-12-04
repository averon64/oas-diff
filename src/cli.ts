import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

import { Command, Option } from 'commander';

import { diffPaths } from './diff.js';
import { loadSpec } from './load-spec.js';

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

      const changes = diffPaths(oldSpec, newSpec);

      // TODO: render the changes as `options.format`. For now, print them as raw JSON.
      const output = `${JSON.stringify(changes, null, 2)}\n`;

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
