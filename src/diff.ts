import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';

import type { OpenApiDocument } from './load-spec.js';

export type ChangeType = 'ADDED' | 'REMOVED';

/** An operation (an HTTP method on a path) that was added or removed. */
export interface Change {
  type: ChangeType;
  /** The path as written in the spec it appears in: the new spec for ADDED, the old one for REMOVED. */
  path: string;
  /** The HTTP method in upper case, e.g. `GET`. */
  method: string;
  /** Removing an operation breaks clients that call it; adding one breaks nobody. */
  breaking: boolean;
  details: string;
}

type PathItem = OpenAPIV3.PathItemObject | OpenAPIV3_1.PathItemObject;
type Operation = OpenAPIV3.OperationObject | OpenAPIV3_1.OperationObject;

interface PathEntry {
  path: string;
  item: PathItem | undefined;
}

/** A path in the old spec and its counterpart in the new spec. At least one side is set. */
interface PathPair {
  before?: PathEntry;
  after?: PathEntry;
}

/** The operation fields of a Path Item Object, in the order the OpenAPI spec lists them. */
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

const DETAILS = {
  ADDED: { wholePath: 'New path.', operationOnly: 'New operation on an existing path.' },
  REMOVED: { wholePath: 'Path removed.', operationOnly: 'Operation removed; the path still exists.' },
} as const;

/**
 * Compares the `paths` of two OpenAPI 3.x documents and lists every operation that was added
 * or removed, sorted by path. Changes are reported per operation, so a new path with GET and
 * POST produces two ADDED changes.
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
        changes.push(toChange('REMOVED', before.path, method, after === undefined, oldOperation));
      } else if (after && newOperation && !oldOperation) {
        changes.push(toChange('ADDED', after.path, method, before === undefined, newOperation));
      }
    }
  }

  // The sort is stable, so the changes on each path stay in METHODS order.
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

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

function toChange(
  type: ChangeType,
  path: string,
  method: string,
  wholePath: boolean,
  operation: Operation,
): Change {
  const details: string[] = [DETAILS[type][wholePath ? 'wholePath' : 'operationOnly']];
  if (type === 'REMOVED' && operation.deprecated === true) {
    details.push('It was already deprecated.');
  }
  if (operation.summary) {
    details.push(`Summary: ${operation.summary}`);
  }

  return {
    type,
    path,
    method: method.toUpperCase(),
    breaking: type === 'REMOVED',
    details: details.join(' '),
  };
}
