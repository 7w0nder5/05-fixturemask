import assert from "node:assert/strict";
import test from "node:test";

import {
  canonicalNode,
  parseJsonSource,
  serializeNode,
} from "../src/json-source.js";

function root(source) {
  return parseJsonSource(source).root;
}

test("the parser accepts one BOM and records source ranges", () => {
  const source = '\uFEFF {"value": [true, false, null, "text", -1.20e+3]}\r\n';
  const document = parseJsonSource(source);

  assert.equal(document.source, source);
  assert.equal(document.root.type, "object");
  assert.equal(document.root.start, 2);
  assert.equal(document.root.end, source.indexOf("}") + 1);
  assert.equal(serializeNode(document.root), '{"value":[true,false,null,"text",-1.20e+3]}');
});

test("duplicate decoded object member names are rejected", () => {
  assert.throws(
    () => parseJsonSource('{"a":1,"a":2}'),
    { code: "DUPLICATE_OBJECT_MEMBER" },
  );
  assert.throws(
    () => parseJsonSource('{"a":1,"\\u0061":2}'),
    { code: "DUPLICATE_OBJECT_MEMBER" },
  );
});

test("invalid and truncated JSON is rejected", () => {
  const invalid = [
    "",
    "\uFEFF",
    "01",
    "1.",
    "1e",
    "true false",
    "tru",
    "[1,]",
    "[1",
    '{"a":}',
    '{"a" 1}',
    '{"a":1,}',
    '{"a":1',
    '"bad\\xescape"',
    '"bad\\u12xz"',
    '"unterminated',
    '"line\nbreak"',
  ];

  for (const source of invalid) {
    assert.throws(() => parseJsonSource(source), { code: "INVALID_JSON" });
  }
  assert.throws(() => parseJsonSource(Buffer.from("{}")), { code: "INVALID_JSON" });
});

test("nesting depth 256 is accepted and depth 257 is rejected", () => {
  const atLimit = `${"[".repeat(256)}0${"]".repeat(256)}`;
  const overLimit = `${"[".repeat(257)}0${"]".repeat(257)}`;

  assert.equal(parseJsonSource(atLimit).root.type, "array");
  assert.throws(() => parseJsonSource(overLimit), { code: "MAX_DEPTH_EXCEEDED" });
});

test("extreme exponents compare by exact decimal value", () => {
  const exponent = "9".repeat(100_000);
  const previousExponent = `${"9".repeat(99_999)}8`;
  const normalized = canonicalNode(root(`1e${exponent}`));

  assert.equal(normalized, canonicalNode(root(`10e${previousExponent}`)));
  assert.notEqual(normalized, canonicalNode(root(`2e${exponent}`)));
});

test("decimal exponent adjustments handle both signs and zero crossings", () => {
  const equalPairs = [
    ["1000", "1e3"],
    ["0.00100", "1e-3"],
    ["100e-2", "1"],
    ["10e-1", "1"],
    ["1e-1", "0.10"],
    ["-10e-1", "-1"],
  ];

  for (const [left, right] of equalPairs) {
    assert.equal(canonicalNode(root(left)), canonicalNode(root(right)));
  }
  assert.notEqual(canonicalNode(root("-0.1")), canonicalNode(root("0.1")));
});

test("canonical values cover every JSON type", () => {
  assert.equal(canonicalNode(root('"text"')), 's:"text"');
  assert.equal(canonicalNode(root("1.2300e2")), "n:123e0");
  assert.equal(canonicalNode(root("-0")), "n:0");
  assert.equal(canonicalNode(root("true")), "b:true");
  assert.equal(canonicalNode(root("false")), "b:false");
  assert.equal(canonicalNode(root("null")), "z:null");
  assert.equal(canonicalNode(root("[1,2]")), "a:[n:1e0,n:2e0]");
  assert.equal(
    canonicalNode(root('{"b":2,"a":1}')),
    'o:{"a":n:1e0,"b":n:2e0}',
  );
});
