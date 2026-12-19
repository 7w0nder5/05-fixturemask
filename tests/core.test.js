import assert from "node:assert/strict";
import test from "node:test";

import {
  applyFixture,
  checkFixture,
  parsePointer,
  parsePolicy,
  pointerInventory,
} from "../src/core.js";

function policy(rules) {
  return JSON.stringify({ schemaVersion: 1, rules });
}

test("pointer inventory includes the root and every node in code-unit order", () => {
  const result = pointerInventory(
    '{"z":1,"a/b":{"~key":[true,null]},"":"HIDDEN_VALUE","array":[],"object":{},"text":"PRIVATE_VALUE"}',
  );

  assert.equal(result.schemaVersion, 1);
  assert.deepEqual(result.pointers, [
    { pointer: "", type: "object" },
    { pointer: "/", type: "string" },
    { pointer: "/array", type: "array" },
    { pointer: "/a~1b", type: "object" },
    { pointer: "/a~1b/~0key", type: "array" },
    { pointer: "/a~1b/~0key/0", type: "boolean" },
    { pointer: "/a~1b/~0key/1", type: "null" },
    { pointer: "/object", type: "object" },
    { pointer: "/text", type: "string" },
    { pointer: "/z", type: "number" },
  ]);
  assert.equal(JSON.stringify(result).includes("HIDDEN_VALUE"), false);
  assert.equal(JSON.stringify(result).includes("PRIVATE_VALUE"), false);
});

test("pointer inventory includes array and scalar roots", () => {
  assert.deepEqual(pointerInventory("[0]").pointers, [
    { pointer: "", type: "array" },
    { pointer: "/0", type: "number" },
  ]);
  assert.deepEqual(pointerInventory('"root text"').pointers, [
    { pointer: "", type: "string" },
  ]);
});

test("pointer inventory handles broad fixtures without losing nested paths", () => {
  const fixture = {};
  for (let index = 0; index < 2_000; index += 1) {
    fixture[`field_${String(index).padStart(4, "0")}`] = { value: index };
  }

  const inventory = pointerInventory(JSON.stringify(fixture));
  assert.equal(inventory.pointers.length, 4_001);
  assert.deepEqual(inventory.pointers.at(-1), {
    pointer: "/field_1999/value",
    type: "number",
  });
});

test("RFC 6901 decoding is exact", () => {
  assert.deepEqual(parsePointer(""), []);
  assert.deepEqual(parsePointer("/a~1b/~0key/0"), ["a/b", "~key", "0"]);
  assert.deepEqual(parsePointer("/~01"), ["~1"]);
  assert.throws(() => parsePointer("#/%20"), { code: "INVALID_POINTER" });
  assert.throws(() => parsePointer("/bad~2escape"), { code: "INVALID_POINTER" });
  assert.throws(() => parsePointer("/bad~"), { code: "INVALID_POINTER" });
  assert.throws(() => parsePointer(1), { code: "INVALID_POINTER" });
});

test("pointer lookup handles escaped members, arrays, and the root", () => {
  const escaped = applyFixture(
    '{"a/b":{"~key":["PRIVATE_VALUE"]}}',
    policy([
      { pointer: "/a~1b/~0key/0", expectedType: "string", replacement: "masked" },
    ]),
  );
  assert.equal(escaped.output, '{"a/b":{"~key":["masked"]}}');

  const root = applyFixture(
    '{"secret":"PRIVATE_VALUE"}',
    policy([
      { pointer: "", expectedType: "object", replacement: { masked: true } },
    ]),
  );
  assert.equal(root.output, '{"masked":true}');
});

test("apply supports all six JSON replacement types", () => {
  const input = '{"array":[1],"boolean":true,"null":null,"number":9,"object":{"keep":"PRIVATE_VALUE"},"string":"PRIVATE_VALUE"}';
  const result = applyFixture(input, policy([
    { pointer: "/array", expectedType: "array", replacement: [2, 3] },
    { pointer: "/boolean", expectedType: "boolean", replacement: false },
    { pointer: "/null", expectedType: "null", replacement: null },
    { pointer: "/number", expectedType: "number", replacement: 0 },
    { pointer: "/object", expectedType: "object", replacement: { masked: true } },
    { pointer: "/string", expectedType: "string", replacement: "masked" },
  ]));

  assert.equal(result.ruleCount, 6);
  assert.equal(
    result.output,
    '{"array":[2,3],"boolean":false,"null":null,"number":0,"object":{"masked":true},"string":"masked"}',
  );
});

test("apply preserves BOM, CRLF, formatting, key order, and untouched number text", () => {
  const input = "\uFEFF{\r\n"
    + '  "keepHuge": 123456789012345678901234567890,\r\n'
    + '  "keepExponent": 1.2300e+45,\r\n'
    + '  "target" : "PRIVATE_VALUE",\r\n'
    + '  "sameName": "PRIVATE_VALUE"\r\n'
    + "}\r\n";
  const expected = "\uFEFF{\r\n"
    + '  "keepHuge": 123456789012345678901234567890,\r\n'
    + '  "keepExponent": 1.2300e+45,\r\n'
    + '  "target" : "masked",\r\n'
    + '  "sameName": "PRIVATE_VALUE"\r\n'
    + "}\r\n";

  const result = applyFixture(input, policy([
    { pointer: "/target", expectedType: "string", replacement: "masked" },
  ]));
  assert.equal(result.output, expected);
});

test("policy schema and rule keys are validated exactly", () => {
  assert.equal(parsePolicy(policy([
    { pointer: "/value", expectedType: "string", replacement: "masked" },
  ])).schemaVersion, 1);

  const invalid = [
    ['{"schemaVersion":2,"rules":[{"pointer":"/x","expectedType":"string","replacement":"x"}]}', "UNSUPPORTED_POLICY_VERSION"],
    ['{"schemaVersion":1.0,"rules":[{"pointer":"/x","expectedType":"string","replacement":"x"}]}', "UNSUPPORTED_POLICY_VERSION"],
    ['{"schemaVersion":1e0,"rules":[{"pointer":"/x","expectedType":"string","replacement":"x"}]}', "UNSUPPORTED_POLICY_VERSION"],
    ['{"schemaVersion":1,"rules":[]}', "INVALID_POLICY"],
    ['{"schemaVersion":1,"rules":[{"pointer":"/x","expectedType":"string"}]}', "INVALID_POLICY"],
    ['{"schemaVersion":1,"rules":[{"pointer":"/x","expectedType":"string","replacement":"x","extra":true}]}', "UNKNOWN_POLICY_KEY"],
    ['{"schemaVersion":1,"rules":[{"pointer":"/x","expectedType":"integer","replacement":1}]}', "INVALID_EXPECTED_TYPE"],
    ['{"schemaVersion":1,"rules":[{"pointer":"/x","expectedType":"number","replacement":"x"}]}', "REPLACEMENT_TYPE_MISMATCH"],
    ['{"schemaVersion":1,"schemaVersion":1,"rules":[{"pointer":"/x","expectedType":"string","replacement":"x"}]}', "DUPLICATE_OBJECT_MEMBER"],
  ];

  for (const [source, code] of invalid) {
    assert.throws(() => parsePolicy(source), { code });
  }
});

test("duplicate and overlapping pointers invalidate the whole policy", () => {
  assert.equal(parsePolicy(policy([
    { pointer: "/z", expectedType: "string", replacement: "z" },
    { pointer: "/a", expectedType: "string", replacement: "a" },
  ])).rules.length, 2);
  assert.equal(parsePolicy(policy([
    { pointer: "/a", expectedType: "string", replacement: "a" },
    { pointer: "/z", expectedType: "string", replacement: "z" },
  ])).rules.length, 2);

  assert.throws(() => parsePolicy(policy([
    { pointer: "/x", expectedType: "string", replacement: "a" },
    { pointer: "/x", expectedType: "string", replacement: "b" },
  ])), { code: "DUPLICATE_POINTER" });

  assert.throws(() => parsePolicy(policy([
    { pointer: "/x", expectedType: "object", replacement: {} },
    { pointer: "/x/y", expectedType: "string", replacement: "masked" },
  ])), { code: "OVERLAPPING_POINTERS" });

  assert.throws(() => parsePolicy(policy([
    { pointer: "", expectedType: "object", replacement: {} },
    { pointer: "/x", expectedType: "string", replacement: "masked" },
  ])), { code: "OVERLAPPING_POINTERS" });
});

test("missing, non-canonical array, and type failures never expose source values", () => {
  const sourceValue = "PRIVATE_VALUE";
  const input = `{"value":${JSON.stringify(sourceValue)},"items":[0]}`;
  const failures = [
    ["/missing", "string", "POINTER_NOT_FOUND"],
    ["/items/01", "number", "POINTER_NOT_FOUND"],
    ["/items/-", "number", "POINTER_NOT_FOUND"],
    ["/value", "number", "TYPE_MISMATCH"],
  ];

  for (const [pointer, expectedType, code] of failures) {
    assert.throws(
      () => applyFixture(input, policy([{ pointer, expectedType, replacement: expectedType === "number" ? 0 : "masked" }])),
      (error) => error.code === code && !error.message.includes(sourceValue),
    );
  }
});

test("check compares numbers without Number conversion and ignores object member order", () => {
  const result = checkFixture(
    '{"object":{"b":2,"a":1},"number":10e99999999999999999999,"array":[2,1]}',
    '{"schemaVersion":1,"rules":['
      + '{"pointer":"/object","expectedType":"object","replacement":{"a":1,"b":2}},'
      + '{"pointer":"/number","expectedType":"number","replacement":1e100000000000000000000},'
      + '{"pointer":"/array","expectedType":"array","replacement":[1,2]}'
      + "]}",
  );

  assert.equal(result.ok, false);
  assert.deepEqual(result.failures, [
    { kind: "replacement", index: 2, pointer: "/array" },
  ]);
});

test("check reports missing, type, and replacement failures without values", () => {
  const result = checkFixture(
    '{"typed":"PRIVATE_VALUE","value":1}',
    policy([
      { pointer: "/missing", expectedType: "string", replacement: "MASKED_VALUE" },
      { pointer: "/typed", expectedType: "number", replacement: 0 },
      { pointer: "/value", expectedType: "number", replacement: 0 },
    ]),
  );

  assert.equal(result.ok, false);
  assert.deepEqual(result.failures, [
    { kind: "missing", index: 0, pointer: "/missing" },
    {
      kind: "type",
      index: 1,
      pointer: "/typed",
      expectedType: "number",
      actualType: "string",
    },
    { kind: "replacement", index: 2, pointer: "/value" },
  ]);
  assert.equal(JSON.stringify(result).includes("PRIVATE_VALUE"), false);
  assert.equal(JSON.stringify(result).includes("MASKED_VALUE"), false);
});

test("composed and decomposed member names remain distinct", () => {
  const input = '{"é":"composed","é":"decomposed"}';
  const result = applyFixture(input, policy([
    { pointer: "/é", expectedType: "string", replacement: "masked" },
  ]));
  assert.equal(result.output, '{"é":"masked","é":"decomposed"}');
});
