# oas-diff

**Detect breaking changes between OpenAPI specs in seconds.**

Compare two versions of an OpenAPI spec and see what changed in its endpoints, parameters, request bodies and response codes, with every change that can break existing clients flagged. Read the result in your terminal, or save it as a Markdown changelog for a pull request or release notes.

- **OpenAPI 3.0 and 3.1**, in YAML or JSON. The two specs don't need to use the same format.
- **`$ref`s are resolved**, including references to other files.
- **No false alarms for renamed path parameters**: `/books/{id}` and `/books/{bookId}` are the same endpoint.

## Installation

```sh
npm install -g oas-diff
```

Or run it without installing:

```sh
npx oas-diff old.yaml new.yaml
```

oas-diff needs Node.js 22.19 or later.

## Usage

```
oas-diff <old-spec> <new-spec> [options]
```

| Option | Description |
| --- | --- |
| `-f, --format <format>` | `terminal` (default) or `markdown` |
| `-o, --out <file>` | Write the output to a file instead of stdout |
| `-V, --version` | Print the version |
| `-h, --help` | Show help |

oas-diff exits with status `0` after a successful comparison, whether or not it found changes, and with `1` if it can't read a spec or the arguments are invalid.

### Terminal output

The [`examples/`](examples) folder has two versions of a small bookstore API. Version 2 adds an endpoint, removes another, requires a new parameter, and stops `PUT /books/{bookId}` from creating books:

```sh
oas-diff examples/v1.yaml examples/v2.yaml
```

```text
GET /authors
  🔴 Removed: operation "List authors" (path removed)

GET /books
  🔴 Added: required parameter `storeId` (query)

PUT /books/{bookId}
  🔴 Removed: response `201`

GET /books/{bookId}/reviews
  🟢 Added: operation "List reviews for a book" (new path)

Summary: 2 additions, 2 removals, 3 breaking changes.
```

In a terminal, the labels are colored: green for additions, yellow for modifications, and red for removals and anything breaking. Colors are left out when the output is piped or written with `--out`. Set `NO_COLOR` to turn them off, or `FORCE_COLOR=1` to force them on.

### Markdown output

```sh
oas-diff examples/v1.yaml examples/v2.yaml --format markdown --out CHANGELOG.md
```

```markdown
## 🚨 Breaking Changes

- `GET /authors`: removed operation "List authors" (path removed)
- `GET /books`: added required parameter `storeId` (query)
- `PUT /books/{bookId}`: removed response `201`

## 🆕 Additions

- `GET /books`: required parameter `storeId` (query)
- `GET /books/{bookId}/reviews`: operation "List reviews for a book" (new path)

## 🗑️ Removals

- `GET /authors`: operation "List authors" (path removed)
- `PUT /books/{bookId}`: response `201`
```

Breaking changes are listed under **Breaking Changes** and again under their own kind. Empty sections are left out. Without `--out`, the Markdown goes to stdout.

## What counts as breaking

| Change | Breaking? |
| --- | --- |
| Endpoint, parameter, request body, media type or request body property removed | Yes |
| Success response (`2xx`) removed | Yes |
| Required parameter, request body or property added | Yes |
| Parameter, request body or property made required | Yes |
| Any other response removed, such as `404` or `default` | No |
| Endpoint, response, media type, or optional parameter, request body or property added | No |

oas-diff doesn't yet compare response bodies, or schema details such as types, enums and value limits.

## Development

```sh
git clone https://github.com/averon64/oas-diff.git
cd oas-diff
npm install
npm run build   # compile src/ to dist/
npm test        # type-check, then run the tests
node bin/cli.js examples/v1.yaml examples/v2.yaml
```

| Path | Contents |
| --- | --- |
| `src/cli.ts` | Command-line interface |
| `src/load-spec.ts` | Reads a spec, parses YAML or JSON, and resolves `$ref`s |
| `src/diff.ts` | Compares two specs and lists the changes |
| `src/formatter.ts` | Renders the changes as terminal text or Markdown |
| `test/` | Unit tests, run with Node's built-in test runner |
| `examples/` | Sample specs: `v1.yaml` and `v2.yaml`, plus `tasks-v1.yaml` and `tasks-v2.json`, which show a JSON spec and a `$ref` to another file |

## License

[MIT](LICENSE)
