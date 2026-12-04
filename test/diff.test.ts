import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { OpenAPIV3 } from 'openapi-types';

import { diffPaths } from '../src/diff.ts';
import type { OpenApiDocument } from '../src/load-spec.ts';

/** A spec with a single operation, GET /tasks, that takes the given parameters. */
function specWithParameters(parameters: OpenAPIV3.ParameterObject[]): OpenApiDocument {
  return {
    openapi: '3.0.3',
    info: { title: 'Test API', version: '1.0.0' },
    paths: {
      '/tasks': {
        get: { parameters, responses: { '200': { description: 'OK' } } },
      },
    },
  };
}

test('removing a required parameter is a breaking change', () => {
  const projectId: OpenAPIV3.ParameterObject = {
    name: 'projectId',
    in: 'query',
    required: true,
    schema: { type: 'string' },
  };

  const changes = diffPaths(specWithParameters([projectId]), specWithParameters([]));

  assert.deepEqual(
    changes.map(({ type, scope, path, method, breaking }) => ({ type, scope, path, method, breaking })),
    [{ type: 'REMOVED', scope: 'parameter', path: '/tasks', method: 'GET', breaking: true }],
  );
});
