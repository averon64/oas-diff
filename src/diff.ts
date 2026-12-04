import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';

import type { OpenApiDocument } from './load-spec.ts';

export type ChangeType = 'ADDED' | 'MODIFIED' | 'REMOVED';

/** What a change is about: a whole operation, or its parameters, request body or responses. */
export type ChangeScope = 'operation' | 'parameter' | 'requestBody' | 'response';

export interface Change {
  type: ChangeType;
  scope: ChangeScope;
  /** The path as written in the new spec, or in the old spec when the operation was removed. */
  path: string;
  /** The HTTP method in upper case, e.g. `GET`. */
  method: string;
  /**
   * Whether the change can break existing clients. Every removal is breaking except a response
   * for a non-success status, which clients simply stop receiving. So is anything clients must
   * now send: a new required parameter, request body or property, or one that became required.
   */
  breaking: boolean;
  /**
   * What changed, as a phrase such as "required parameter `limit` (query)". Backticks mark code.
   * Values from the spec never contain backticks, so they always come in pairs.
   */
  details: string;
}

type PathItem = OpenAPIV3.PathItemObject | OpenAPIV3_1.PathItemObject;
type Operation = OpenAPIV3.OperationObject | OpenAPIV3_1.OperationObject;
type Parameter = OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;

interface PathEntry {
  path: string;
  item: PathItem | undefined;
}

/** A path in the old spec and its counterpart in the new spec. At least one side is set. */
interface PathPair {
  before?: PathEntry;
  after?: PathEntry;
}

/** Records changes for one operation and scope. */
interface Recorder {
  added(breaking: boolean, details: string): void;
  modified(breaking: boolean, details: string): void;
  /** Removals are breaking unless `breaking` is false. */
  removed(details: string, breaking?: boolean): void;
}

/** The property names of an object schema, and the names it requires. */
interface Shape {
  properties: Set<string>;
  required: Set<string>;
}

/** The operation fields of a Path Item Object, in the order the OpenAPI spec lists them. */
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

/**
 * Compares the `paths` of two dereferenced OpenAPI 3.x documents (as returned by `loadSpec`).
 * Reports operations that were added or removed and, for operations in both documents, changes
 * to their parameters and request body. Changes are sorted by path.
 *
 * Paths that differ only in the names of their parameters (`/tasks/{id}` and `/tasks/{taskId}`)
 * are the same endpoint to a client, so they are compared as one path.
 */
export function diffPaths(oldSpec: OpenApiDocument, newSpec: OpenApiDocument): Change[] {
  const changes: Change[] = [];

  for (const { before, after } of pairPaths(pathsOf(oldSpec), pathsOf(newSpec))) {
    for (const method of METHODS) {
      const oldOperation = before?.item?.[method];
      const newOperation = after?.item?.[method];

      if (before && oldOperation && !newOperation) {
        recorder(changes, before.path, method, 'operation').removed(
          describeOperation('REMOVED', after === undefined, oldOperation),
        );
      } else if (after && newOperation && !oldOperation) {
        recorder(changes, after.path, method, 'operation').added(
          false,
          describeOperation('ADDED', before === undefined, newOperation),
        );
      } else if (before && after && oldOperation && newOperation) {
        diffParameters(
          recorder(changes, after.path, method, 'parameter'),
          parametersOf(before.item, oldOperation),
          parametersOf(after.item, newOperation),
        );
        diffRequestBody(
          recorder(changes, after.path, method, 'requestBody'),
          oldOperation.requestBody,
          newOperation.requestBody,
        );
        diffResponses(
          recorder(changes, after.path, method, 'response'),
          oldOperation.responses,
          newOperation.responses,
        );
      }
    }
  }

  // The sort is stable, so each path's changes stay in the order they were found: by method
  // (in METHODS order), then parameters, request body and responses.
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function recorder(changes: Change[], path: string, method: string, scope: ChangeScope): Recorder {
  const where = { scope, path, method: method.toUpperCase() };
  return {
    added(breaking, details) {
      changes.push({ type: 'ADDED', ...where, breaking, details });
    },
    modified(breaking, details) {
      changes.push({ type: 'MODIFIED', ...where, breaking, details });
    },
    removed(details, breaking = true) {
      changes.push({ type: 'REMOVED', ...where, breaking, details });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Paths and operations

function pathsOf(spec: OpenApiDocument): PathEntry[] {
  const paths: Record<string, PathItem | undefined> = spec.paths ?? {};
  return Object.entries(paths)
    .filter(([path]) => path.startsWith('/')) // other keys are `x-` extensions
    .map(([path, item]) => ({ path, item }));
}

/**
 * Pairs each old path with its counterpart in the new spec, if it has one. Identical paths
 * are paired first. The rest are then paired by template, so renaming a path parameter
 * isn't reported as a removed path plus an added one.
 */
function pairPaths(oldPaths: PathEntry[], newPaths: PathEntry[]): PathPair[] {
  const unpaired = new Map(newPaths.map((entry) => [entry.path, entry]));
  const claim = (entry: PathEntry | undefined): PathEntry | undefined => {
    if (entry) unpaired.delete(entry.path);
    return entry;
  };

  const pairs = oldPaths.map((before) => ({ before, after: claim(unpaired.get(before.path)) }));
  for (const pair of pairs) {
    if (pair.after) continue;
    const template = toTemplate(pair.before.path);
    pair.after = claim([...unpaired.values()].find((entry) => toTemplate(entry.path) === template));
  }

  return [...pairs, ...Array.from(unpaired.values(), (after) => ({ after }))];
}

/** `/tasks/{taskId}/notes/{noteId}` becomes `/tasks/{}/notes/{}`. */
function toTemplate(path: string): string {
  return path.replace(/\{[^}]*\}/g, '{}');
}

/** For example `operation "List users" (path removed, was deprecated)`. */
function describeOperation(type: ChangeType, wholePath: boolean, operation: Operation): string {
  const notes: string[] = [];
  if (wholePath) {
    notes.push(type === 'ADDED' ? 'new path' : 'path removed');
  }
  if (type === 'REMOVED' && operation.deprecated === true) {
    notes.push('was deprecated');
  }

  const summary = operation.summary ? ` "${literal(String(operation.summary))}"` : '';
  return `operation${summary}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Parameters

/**
 * The parameters an operation accepts, keyed by location and name, with operation-level
 * parameters overriding path-level ones. Path parameters are left out: paired paths share a
 * template, so they always have the same path parameters, whatever they are called.
 */
function parametersOf(pathItem: PathItem | undefined, operation: Operation): Map<string, Parameter> {
  const parameters = new Map<string, Parameter>();
  for (const parameter of [...asArray(pathItem?.parameters), ...asArray(operation.parameters)]) {
    if (isParameter(parameter) && parameter.in !== 'path') {
      // HTTP header names are case-insensitive.
      const name = parameter.in === 'header' ? parameter.name.toLowerCase() : parameter.name;
      parameters.set(`${parameter.in}:${name}`, parameter);
    }
  }
  return parameters;
}

function diffParameters(
  record: Recorder,
  before: Map<string, Parameter>,
  after: Map<string, Parameter>,
): void {
  for (const key of sortedUnion(before.keys(), after.keys())) {
    const oldParameter = before.get(key);
    const newParameter = after.get(key);

    if (oldParameter && !newParameter) {
      record.removed(describeParameter(oldParameter));
    } else if (newParameter && !oldParameter) {
      const required = newParameter.required === true;
      record.added(required, `${required ? 'required ' : ''}${describeParameter(newParameter)}`);
    } else if (newParameter?.required === true && oldParameter?.required !== true) {
      record.modified(true, `${describeParameter(newParameter)} is now required`);
    }
  }
}

/** For example ``parameter `limit` (query)``. */
function describeParameter(parameter: Parameter): string {
  return `parameter \`${literal(parameter.name)}\` (${literal(parameter.in)})`;
}

// ---------------------------------------------------------------------------------------------
// Request bodies

function diffRequestBody(record: Recorder, oldBody: unknown, newBody: unknown): void {
  const before = isRecord(oldBody) ? oldBody : undefined;
  const after = isRecord(newBody) ? newBody : undefined;

  if (!after) {
    if (before) record.removed('request body');
    return;
  }
  if (!before) {
    const required = after.required === true;
    record.added(required, required ? 'required request body' : 'request body');
    return;
  }

  if (after.required === true && before.required !== true) {
    record.modified(true, 'request body is now required');
  }

  const oldContent = isRecord(before.content) ? before.content : {};
  const newContent = isRecord(after.content) ? after.content : {};
  for (const mediaType of sortedUnion(Object.keys(oldContent), Object.keys(newContent))) {
    const oldMedia = oldContent[mediaType];
    const newMedia = newContent[mediaType];
    const name = literal(mediaType);

    if (!isRecord(newMedia)) {
      record.removed(`request body media type \`${name}\``);
    } else if (!isRecord(oldMedia)) {
      record.added(false, `request body media type \`${name}\``);
    } else {
      diffProperties(record, `${name} request body`, oldMedia.schema, newMedia.schema);
    }
  }
}

/**
 * Compares the top-level properties of two schemas. `where` names the schema in details,
 * for example "application/json request body".
 */
function diffProperties(record: Recorder, where: string, oldSchema: unknown, newSchema: unknown): void {
  const before = shapeOf(oldSchema);
  const after = shapeOf(newSchema);
  const describe = (name: string): string => `property \`${literal(name)}\` (${where})`;

  for (const name of sortedUnion(before.properties, after.properties, after.required)) {
    if (before.properties.has(name) && !after.properties.has(name)) {
      record.removed(describe(name));
    } else if (after.properties.has(name) && !before.properties.has(name)) {
      const required = after.required.has(name);
      record.added(required, `${required ? 'required ' : ''}${describe(name)}`);
    } else if (after.required.has(name) && !before.required.has(name)) {
      record.modified(true, `${describe(name)} is now required`);
    }
  }
}

/** The properties of an object schema and the names it requires, including those from `allOf`. */
function shapeOf(schema: unknown): Shape {
  const shape: Shape = { properties: new Set(), required: new Set() };
  const seen = new Set<object>();

  const visit = (node: unknown): void => {
    if (!isRecord(node) || seen.has(node)) return; // `seen` guards against circular allOf
    seen.add(node);
    if (isRecord(node.properties)) {
      for (const name of Object.keys(node.properties)) shape.properties.add(name);
    }
    for (const name of asArray(node.required)) {
      if (typeof name === 'string') shape.required.add(name);
    }
    asArray(node.allOf).forEach(visit);
  };

  visit(schema);
  return shape;
}

// ---------------------------------------------------------------------------------------------
// Responses

/**
 * Compares response status codes. Removing a success status breaks clients that expect it.
 * Removing any other status, such as an error, doesn't: clients just stop receiving it.
 */
function diffResponses(record: Recorder, oldResponses: unknown, newResponses: unknown): void {
  const before = isRecord(oldResponses) ? oldResponses : {};
  const after = isRecord(newResponses) ? newResponses : {};
  const codes = sortedUnion(Object.keys(before), Object.keys(after)).filter(
    (code) => !code.startsWith('x-'), // extensions, not status codes
  );

  for (const code of codes) {
    const details = `response \`${literal(code)}\``;
    if (!Object.hasOwn(after, code)) {
      record.removed(details, isSuccessStatus(code));
    } else if (!Object.hasOwn(before, code)) {
      record.added(false, details);
    }
  }
}

/** `200`, `204` and the `2XX` range are success statuses; `404` and `default` are not. */
function isSuccessStatus(code: string): boolean {
  return /^2(\d\d|XX)$/i.test(code);
}

// ---------------------------------------------------------------------------------------------
// Helpers. The specs are dereferenced but not validated, so nested values are checked
// before use rather than trusted to match their OpenAPI types.

function sortedUnion(...lists: Iterable<string>[]): string[] {
  return [...new Set(lists.flatMap((list) => [...list]))].sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isParameter(value: unknown): value is Parameter {
  return isRecord(value) && typeof value.name === 'string' && typeof value.in === 'string';
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Makes a value from the spec safe to put in `details`, where backticks mark code. */
function literal(text: string): string {
  return text.replaceAll('`', "'");
}
