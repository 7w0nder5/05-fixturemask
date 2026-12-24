# FixtureMask · Redact selected fields in a JSON fixture

You need a sample order for a regression test, but the customer email must stay private. The [example policy](examples/policy.json) replaces `/customer/email` with `masked@example.test` and leaves the order total `42.5` intact. Only the listed [JSON Pointers](https://www.rfc-editor.org/rfc/rfc6901) are changed. Review the rest of the data before sharing.

[简体中文](README.zh-CN.md)

## Try the sample order

Run these commands locally with Node.js 20 or newer. Existing output files are never overwritten.

List every pointer and JSON type without printing values:

```sh
node ./src/cli.js pointers ./examples/customer.raw.json
```

Create a new masked fixture:

```sh
node ./src/cli.js apply ./examples/customer.raw.json --policy ./examples/policy.json --output ./customer.masked.json
```

Verify that a fixture contains every configured replacement:

```sh
node ./src/cli.js check ./customer.masked.json --policy ./examples/policy.json
```

When installed from the repository, the same commands are available through the `fixturemask` executable.

Run `npm run demo` for a disposable end-to-end proof. It first confirms that the raw fixture fails all three policy rules, applies the policy to a temporary output, checks that output, and compares it byte-for-byte with the checked-in expected fixture. It prints only exit codes, counts, and the comparison result; fixture values are not included.

## A slash inside a field name

Inspect the three replacements. The literal key `display/name` needs `display~1name` in its pointer. The amount remains `42.5`. A successful check covers only the listed fields.

[Input](examples/customer.raw.json) · [Three rules](examples/policy.json) · [Expected output](examples/customer.masked.json) · [Span tracking](src/json-source.js)

## Policy format

```json
{
  "schemaVersion": 1,
  "rules": [
    {
      "pointer": "/request/headers/authorization",
      "replacement": "[MASKED]",
      "expectedType": "string"
    }
  ]
}
```

The top-level fields must be exactly `schemaVersion` and `rules`. `schemaVersion` must use the exact JSON number token `1`; equivalent spellings such as `1.0` and `1e0` are rejected. Each rule must contain exactly `pointer`, `replacement`, and `expectedType`. `rules` must be non-empty, and `expectedType` must be one of `object`, `array`, `string`, `number`, `boolean`, or `null`. A replacement must have that exact JSON type.

Pointers are exact and case-sensitive. FixtureMask does not normalize Unicode, decode URI fragments, accept wildcards, or search recursively. Array indexes have no leading zero. Duplicate pointers and ancestor/descendant overlaps make the complete policy invalid.

## Commands and exit codes

| Command | Success | Policy mismatch | Invocation, I/O, JSON, or policy error |
| --- | ---: | ---: | ---: |
| `pointers <input.json>` | `0` | — | `2` |
| `apply <input.json> --policy <policy.json> --output <output.json>` | `0` | — | `2` |
| `check <input.json> --policy <policy.json>` | `0` | `1` | `2` |

`check` returns `1` when a pointer is absent, its type differs, or its value does not equal the configured replacement.

Value comparison does not use JavaScript floating-point conversion. Numerically equal JSON number spellings compare equal, object member order is ignored, array order remains significant, and decoded strings are compared exactly without Unicode normalization.

## Source preservation

`apply` parses node ranges and replaces them from the end of the file toward the beginning. It does not parse and reserialize the complete fixture. Untargeted whitespace, line endings, member order, a leading UTF-8 BOM, and number spellings therefore remain unchanged.

Both the fixture and policy must be strict UTF-8 JSON. Duplicate object member names are rejected. The input limit is 10 MiB, the policy limit is 1 MiB, and the nesting limit is 256 containers. Each input is read through one file handle and checked before and after the bounded read; a concurrent replacement or content change fails the operation. Both reads finish before validation, and the input-file diagnostic has fixed priority if both reads fail.

Output creation is no-overwrite and atomic on supported local file systems: FixtureMask writes and synchronizes a private same-directory temporary file, then publishes it with a hard link. If the destination exists or hard links are unavailable, the command fails without a fallback that could replace data.

If publication succeeds but the temporary hard-link name cannot be removed, `apply` reports `CLEANUP_FAILED` and identifies that exact temporary path. The official output is complete, but both names refer to the masked content until the temporary name is removed.

## Security boundary

FixtureMask processes only rules you provide. It does not prove that undeclared fixture values are safe. Review the pointer inventory and policy before sharing generated files.

Diagnostics never include source or replacement values. They can include pointer strings, JSON member names inside those pointers, and file paths; treat logs and `pointers` output as potentially sensitive. See [SECURITY.md](SECURITY.md) for reporting guidance and the full boundary.

## Development

```sh
npm test
npm run test:coverage:gate
npm run check
npm run test:package
npm pack --dry-run
```

The repository is licensed under the [MIT License](LICENSE). Release history is recorded in [CHANGELOG.md](CHANGELOG.md).


---

[Project index](https://github.com/7w0nder5)　·　[CI runs](https://github.com/7w0nder5/05-fixturemask/actions)
