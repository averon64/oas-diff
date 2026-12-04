import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';
import { parse as parseYaml } from 'yaml';

/** An OpenAPI 3.0 or 3.1 document with every `$ref` resolved. */
export type OpenApiDocument = OpenAPIV3.Document | OpenAPIV3_1.Document;

const FS_ERROR_MESSAGES: Record<string, string> = {
  ENOENT: 'file not found',
  EISDIR: 'expected a file but found a directory',
  EACCES: 'permission denied',
};

/**
 * Loads an OpenAPI 3.x spec from a YAML or JSON file and resolves all of its `$ref`s,
 * including references to other files.
 */
export async function loadSpec(specPath: string): Promise<OpenApiDocument> {
  const absolutePath = resolve(specPath);

  // YAML 1.2 is a superset of JSON, so one parser handles both formats. Merge keys (`<<`)
  // are off by default in YAML 1.2, but hand-written specs use them, so turn them on.
  const document: unknown = parseYaml(await readSpecFile(absolutePath), { merge: true });
  assertOpenApi3(document);

  // Passing the file path alongside the parsed document makes relative $refs
  // (e.g. `./schemas/error.yaml`) resolve against the spec's directory, not the cwd.
  // The options argument is required: without it, swagger-parser takes `document`
  // to be the options and re-reads the file from disk itself.
  const dereferenced = await SwaggerParser.dereference(absolutePath, document, {});
  return dereferenced as OpenApiDocument;
}

async function readSpecFile(absolutePath: string): Promise<string> {
  try {
    return await readFile(absolutePath, 'utf8');
  } catch (error) {
    const friendlyMessage = FS_ERROR_MESSAGES[(error as NodeJS.ErrnoException).code ?? ''];
    throw friendlyMessage === undefined ? error : new Error(friendlyMessage, { cause: error });
  }
}

/**
 * Checks what the rest of the tool relies on. Everything else (paths, version formats, ...)
 * is checked by swagger-parser during dereferencing.
 */
function assertOpenApi3(document: unknown): asserts document is OpenApiDocument {
  if (document === null || document === undefined) {
    throw new Error('the file is empty');
  }
  if (!isRecord(document)) {
    throw new Error('expected a YAML/JSON object at the top level');
  }
  if ('swagger' in document) {
    throw new Error(
      `this is a Swagger ${String(document.swagger)} document; oas-diff only supports OpenAPI 3.x`,
    );
  }

  const { openapi, info } = document;
  if (openapi === undefined) {
    throw new Error('no "openapi" field found; is this an OpenAPI 3.x document?');
  }
  if (typeof openapi !== 'string') {
    throw new Error('the "openapi" field must be a string such as "3.0.3" (quote it in YAML)');
  }
  if (!openapi.startsWith('3.')) {
    throw new Error(`unsupported OpenAPI version ${openapi}; oas-diff only supports OpenAPI 3.x`);
  }
  if (!isRecord(info) || typeof info.title !== 'string') {
    throw new Error('missing the required "info.title" field');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
