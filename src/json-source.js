import { FixtureMaskError } from "./errors.js";

const NUMBER_PATTERN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const MAX_NESTING_DEPTH = 256;

class JsonSourceParser {
  constructor(source, label) {
    this.source = source;
    this.label = label;
    this.index = source.startsWith("\uFEFF") ? 1 : 0;
  }

  fail(code = "INVALID_JSON") {
    throw new FixtureMaskError(
      code,
      `${this.label} is not valid JSON at offset ${this.index}`,
    );
  }

  skipWhitespace() {
    while (
      this.source[this.index] === " "
      || this.source[this.index] === "\t"
      || this.source[this.index] === "\r"
      || this.source[this.index] === "\n"
    ) {
      this.index += 1;
    }
  }

  parse() {
    this.skipWhitespace();
    if (this.index >= this.source.length) {
      this.fail();
    }
    const root = this.parseValue(0);
    this.skipWhitespace();
    if (this.index !== this.source.length) {
      this.fail();
    }
    return { source: this.source, root };
  }

  parseValue(depth) {
    if (depth > MAX_NESTING_DEPTH) {
      this.fail("MAX_DEPTH_EXCEEDED");
    }
    const character = this.source[this.index];
    if (character === "{") {
      return this.parseObject(depth);
    }
    if (character === "[") {
      return this.parseArray(depth);
    }
    if (character === '"') {
      return this.parseString();
    }
    if (character === "t") {
      return this.parseLiteral("true", "boolean", true);
    }
    if (character === "f") {
      return this.parseLiteral("false", "boolean", false);
    }
    if (character === "n") {
      return this.parseLiteral("null", "null", null);
    }
    if (character === "-" || (character >= "0" && character <= "9")) {
      return this.parseNumber();
    }
    this.fail();
  }

  parseLiteral(literal, type, value) {
    const start = this.index;
    if (!this.source.startsWith(literal, start)) {
      this.fail();
    }
    this.index += literal.length;
    return { type, value, start, end: this.index };
  }

  parseNumber() {
    const start = this.index;
    NUMBER_PATTERN.lastIndex = start;
    const match = NUMBER_PATTERN.exec(this.source);
    if (!match) {
      this.fail();
    }
    this.index = NUMBER_PATTERN.lastIndex;
    return {
      type: "number",
      raw: this.source.slice(start, this.index),
      start,
      end: this.index,
    };
  }

  parseString() {
    const start = this.index;
    this.index += 1;

    while (this.index < this.source.length) {
      const character = this.source[this.index];
      if (character === '"') {
        this.index += 1;
        const raw = this.source.slice(start, this.index);
        try {
          return {
            type: "string",
            value: JSON.parse(raw),
            start,
            end: this.index,
          };
        } catch {
          this.fail();
        }
      }

      if (character === "\\") {
        const escape = this.source[this.index + 1];
        if ('"\\/bfnrt'.includes(escape)) {
          this.index += 2;
          continue;
        }
        if (escape === "u") {
          const hex = this.source.slice(this.index + 2, this.index + 6);
          if (hex.length !== 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
            this.fail();
          }
          this.index += 6;
          continue;
        }
        this.fail();
      }

      if (character.charCodeAt(0) < 0x20) {
        this.fail();
      }
      this.index += 1;
    }

    this.fail();
  }

  parseObject(depth) {
    const start = this.index;
    const members = [];
    const byKey = new Map();
    this.index += 1;
    this.skipWhitespace();

    if (this.source[this.index] === "}") {
      this.index += 1;
      return { type: "object", members, byKey, start, end: this.index };
    }

    while (this.index < this.source.length) {
      if (this.source[this.index] !== '"') {
        this.fail();
      }
      const keyNode = this.parseString();
      if (byKey.has(keyNode.value)) {
        this.fail("DUPLICATE_OBJECT_MEMBER");
      }
      this.skipWhitespace();
      if (this.source[this.index] !== ":") {
        this.fail();
      }
      this.index += 1;
      this.skipWhitespace();
      const value = this.parseValue(depth + 1);
      const member = { key: keyNode.value, keyNode, value };
      members.push(member);
      byKey.set(member.key, member);
      this.skipWhitespace();

      if (this.source[this.index] === "}") {
        this.index += 1;
        return { type: "object", members, byKey, start, end: this.index };
      }
      if (this.source[this.index] !== ",") {
        this.fail();
      }
      this.index += 1;
      this.skipWhitespace();
    }

    this.fail();
  }

  parseArray(depth) {
    const start = this.index;
    const items = [];
    this.index += 1;
    this.skipWhitespace();

    if (this.source[this.index] === "]") {
      this.index += 1;
      return { type: "array", items, start, end: this.index };
    }

    while (this.index < this.source.length) {
      items.push(this.parseValue(depth + 1));
      this.skipWhitespace();
      if (this.source[this.index] === "]") {
        this.index += 1;
        return { type: "array", items, start, end: this.index };
      }
      if (this.source[this.index] !== ",") {
        this.fail();
      }
      this.index += 1;
      this.skipWhitespace();
    }

    this.fail();
  }
}

export function parseJsonSource(source, label = "input") {
  if (typeof source !== "string") {
    throw new FixtureMaskError("INVALID_JSON", `${label} must be text`);
  }
  return new JsonSourceParser(source, label).parse();
}

export function serializeNode(node) {
  if (node.type === "string") {
    return JSON.stringify(node.value);
  }
  if (node.type === "number") {
    return node.raw;
  }
  if (node.type === "boolean") {
    return node.value ? "true" : "false";
  }
  if (node.type === "null") {
    return "null";
  }
  if (node.type === "array") {
    return `[${node.items.map(serializeNode).join(",")}]`;
  }
  return `{${node.members
    .map((member) => `${JSON.stringify(member.key)}:${serializeNode(member.value)}`)
    .join(",")}}`;
}

function compareDecimalMagnitudeToSmall(magnitude, value) {
  const valueText = String(value);
  if (magnitude.length !== valueText.length) {
    return magnitude.length < valueText.length ? -1 : 1;
  }
  if (magnitude === valueText) return 0;
  return magnitude < valueText ? -1 : 1;
}

function addSmallToDecimalMagnitude(magnitude, value) {
  if (value === 0) return magnitude;
  const digits = [...magnitude];
  let carry = value;

  for (let index = digits.length - 1; index >= 0 && carry > 0; index -= 1) {
    const sum = Number(digits[index]) + carry;
    digits[index] = String(sum % 10);
    carry = Math.floor(sum / 10);
  }
  return `${carry > 0 ? String(carry) : ""}${digits.join("")}`;
}

function subtractSmallFromDecimalMagnitude(magnitude, value) {
  const digits = [...magnitude];
  let remaining = value;

  for (let index = digits.length - 1; index >= 0 && remaining > 0; index -= 1) {
    let difference = Number(digits[index]) - (remaining % 10);
    remaining = Math.floor(remaining / 10);
    if (difference < 0) {
      difference += 10;
      remaining += 1;
    }
    digits[index] = String(difference);
  }
  return digits.join("").replace(/^0+/, "") || "0";
}

function addSmallToSignedDecimal(raw, adjustment) {
  const negative = raw.startsWith("-");
  const unsigned = raw.startsWith("-") || raw.startsWith("+") ? raw.slice(1) : raw;
  const magnitude = unsigned.replace(/^0+/, "") || "0";
  const sign = magnitude === "0" ? 0 : negative ? -1 : 1;

  if (adjustment === 0) {
    return sign < 0 ? `-${magnitude}` : magnitude;
  }
  if (sign === 0) {
    return String(adjustment);
  }

  const adjustmentSign = adjustment < 0 ? -1 : 1;
  const adjustmentMagnitude = Math.abs(adjustment);
  if (sign === adjustmentSign) {
    const sum = addSmallToDecimalMagnitude(magnitude, adjustmentMagnitude);
    return sign < 0 ? `-${sum}` : sum;
  }

  const comparison = compareDecimalMagnitudeToSmall(magnitude, adjustmentMagnitude);
  if (comparison === 0) return "0";
  if (comparison > 0) {
    const difference = subtractSmallFromDecimalMagnitude(magnitude, adjustmentMagnitude);
    return sign < 0 ? `-${difference}` : difference;
  }
  const difference = subtractSmallFromDecimalMagnitude(
    String(adjustmentMagnitude),
    Number(magnitude),
  );
  return adjustmentSign < 0 ? `-${difference}` : difference;
}

function normalizeNumber(raw) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  let digits = `${match[2]}${match[3] ?? ""}`.replace(/^0+/, "");

  if (digits === "") {
    return "0";
  }

  let finalDigit = digits.length - 1;
  while (digits[finalDigit] === "0") finalDigit -= 1;
  const trailingZeroCount = digits.length - finalDigit - 1;
  digits = digits.slice(0, finalDigit + 1);
  const exponent = addSmallToSignedDecimal(
    match[4] ?? "0",
    trailingZeroCount - (match[3]?.length ?? 0),
  );
  return `${match[1]}${digits}e${exponent}`;
}

export function canonicalNode(node) {
  if (node.type === "string") {
    return `s:${JSON.stringify(node.value)}`;
  }
  if (node.type === "number") {
    return `n:${normalizeNumber(node.raw)}`;
  }
  if (node.type === "boolean") {
    return node.value ? "b:true" : "b:false";
  }
  if (node.type === "null") {
    return "z:null";
  }
  if (node.type === "array") {
    return `a:[${node.items.map(canonicalNode).join(",")}]`;
  }

  const members = [...node.members].sort((left, right) => {
    if (left.key < right.key) return -1;
    if (left.key > right.key) return 1;
    return 0;
  });
  return `o:{${members
    .map((member) => `${JSON.stringify(member.key)}:${canonicalNode(member.value)}`)
    .join(",")}}`;
}
