import { FixtureMaskError } from "./errors.js";
import { canonicalNode, parseJsonSource, serializeNode } from "./json-source.js";

const JSON_TYPES = new Set(["array", "boolean", "null", "number", "object", "string"]);
const POLICY_KEYS = new Set(["schemaVersion", "rules"]);
const RULE_KEYS = new Set(["pointer", "expectedType", "replacement"]);

function decodePointerToken(token, pointer) {
  let decoded = "";
  for (let index = 0; index < token.length; index += 1) {
    if (token[index] !== "~") {
      decoded += token[index];
      continue;
    }
    if (token[index + 1] === "0") {
      decoded += "~";
    } else if (token[index + 1] === "1") {
      decoded += "/";
    } else {
      throw new FixtureMaskError(
        "INVALID_POINTER",
        `pointer ${JSON.stringify(pointer)} contains an invalid escape`,
      );
    }
    index += 1;
  }
  return decoded;
}

export function parsePointer(pointer) {
  if (typeof pointer !== "string") {
    throw new FixtureMaskError("INVALID_POINTER", "each pointer must be a string");
  }
  if (pointer === "") {
    return [];
  }
  if (!pointer.startsWith("/")) {
    throw new FixtureMaskError(
      "INVALID_POINTER",
      `pointer ${JSON.stringify(pointer)} must be empty or start with "/"`,
    );
  }
  return pointer.slice(1).split("/").map((token) => decodePointerToken(token, pointer));
}

function encodePointerToken(token) {
  return token.replaceAll("~", "~0").replaceAll("/", "~1");
}

function exactKeys(node, allowed, label) {
  if (node.type !== "object") {
    throw new FixtureMaskError("INVALID_POLICY", `${label} must be an object`);
  }
  const unknown = node.members.find((member) => !allowed.has(member.key));
  if (unknown) {
    throw new FixtureMaskError(
      "UNKNOWN_POLICY_KEY",
      `${label} contains unknown key ${JSON.stringify(unknown.key)}`,
    );
  }
}

function member(node, key, label) {
  const found = node.byKey.get(key);
  if (!found) {
    throw new FixtureMaskError("INVALID_POLICY", `${label} requires key ${JSON.stringify(key)}`);
  }
  return found.value;
}

function scalarString(node, label) {
  if (node.type !== "string") {
    throw new FixtureMaskError("INVALID_POLICY", `${label} must be a string`);
  }
  return node.value;
}

function tokensEqual(left, right) {
  return left.length === right.length && left.every((token, index) => token === right[index]);
}

function properPrefix(prefix, value) {
  return prefix.length < value.length && prefix.every((token, index) => token === value[index]);
}

function compareTokenLists(left, right) {
  const sharedLength = Math.min(left.length, right.length);
  for (let index = 0; index < sharedLength; index += 1) {
    if (left[index] < right[index]) return -1;
    if (left[index] > right[index]) return 1;
  }
  return left.length - right.length;
}

export function parsePolicy(source) {
  const policyDocument = parseJsonSource(source, "policy");
  const root = policyDocument.root;
  exactKeys(root, POLICY_KEYS, "policy");

  const schemaVersion = member(root, "schemaVersion", "policy");
  if (schemaVersion.type !== "number" || schemaVersion.raw !== "1") {
    throw new FixtureMaskError(
      "UNSUPPORTED_POLICY_VERSION",
      "policy schemaVersion must be 1",
    );
  }

  const rulesNode = member(root, "rules", "policy");
  if (rulesNode.type !== "array" || rulesNode.items.length === 0) {
    throw new FixtureMaskError("INVALID_POLICY", "policy rules must be a non-empty array");
  }

  const rules = rulesNode.items.map((ruleNode, index) => {
    const label = `rule ${index + 1}`;
    exactKeys(ruleNode, RULE_KEYS, label);
    const pointer = scalarString(member(ruleNode, "pointer", label), `${label} pointer`);
    const expectedType = scalarString(
      member(ruleNode, "expectedType", label),
      `${label} expectedType`,
    );
    const replacement = member(ruleNode, "replacement", label);

    if (!JSON_TYPES.has(expectedType)) {
      throw new FixtureMaskError(
        "INVALID_EXPECTED_TYPE",
        `${label} has unsupported expectedType ${JSON.stringify(expectedType)}`,
      );
    }
    if (replacement.type !== expectedType) {
      throw new FixtureMaskError(
        "REPLACEMENT_TYPE_MISMATCH",
        `${label} replacement type must match expectedType ${JSON.stringify(expectedType)}`,
      );
    }

    return {
      pointer,
      expectedType,
      tokens: parsePointer(pointer),
      replacementText: serializeNode(replacement),
      replacementCanonical: canonicalNode(replacement),
    };
  });

  const orderedRules = rules
    .map((rule, index) => ({ rule, index }))
    .sort((left, right) => compareTokenLists(left.rule.tokens, right.rule.tokens));

  for (let index = 1; index < orderedRules.length; index += 1) {
    const left = orderedRules[index - 1];
    const right = orderedRules[index];
    if (tokensEqual(left.rule.tokens, right.rule.tokens)) {
      throw new FixtureMaskError(
        "DUPLICATE_POINTER",
        `rules ${left.index + 1} and ${right.index + 1} use the same pointer`,
      );
    }
    if (properPrefix(left.rule.tokens, right.rule.tokens)) {
      throw new FixtureMaskError(
        "OVERLAPPING_POINTERS",
        `rules ${left.index + 1} and ${right.index + 1} target overlapping pointers`,
      );
    }
  }

  return { schemaVersion: 1, rules };
}

function arrayIndex(token) {
  if (token !== "0" && !/^[1-9]\d*$/.test(token)) {
    return null;
  }
  const value = Number(token);
  return Number.isSafeInteger(value) ? value : null;
}

function resolveNode(root, tokens) {
  let current = root;
  for (const token of tokens) {
    if (current.type === "object") {
      const found = current.byKey.get(token);
      if (!found) {
        return null;
      }
      current = found.value;
      continue;
    }
    if (current.type === "array") {
      const index = arrayIndex(token);
      if (index === null || index >= current.items.length) {
        return null;
      }
      current = current.items[index];
      continue;
    }
    return null;
  }
  return current;
}

function validateTargets(inputRoot, rules) {
  return rules.map((rule, index) => {
    const node = resolveNode(inputRoot, rule.tokens);
    if (!node) {
      throw new FixtureMaskError(
        "POINTER_NOT_FOUND",
        `rule ${index + 1} at ${JSON.stringify(rule.pointer)} did not resolve`,
      );
    }
    if (node.type !== rule.expectedType) {
      throw new FixtureMaskError(
        "TYPE_MISMATCH",
        `rule ${index + 1} at ${JSON.stringify(rule.pointer)} expected type ${JSON.stringify(rule.expectedType)} but found ${JSON.stringify(node.type)}`,
      );
    }
    return { rule, node };
  });
}

export function applyFixture(inputSource, policySource) {
  const input = parseJsonSource(inputSource, "input");
  const policy = parsePolicy(policySource);
  const targets = validateTargets(input.root, policy.rules)
    .sort((left, right) => right.node.start - left.node.start);

  const reversedParts = [];
  let cursor = inputSource.length;
  for (const { rule, node } of targets) {
    reversedParts.push(inputSource.slice(node.end, cursor), rule.replacementText);
    cursor = node.start;
  }
  reversedParts.push(inputSource.slice(0, cursor));
  const output = reversedParts.reverse().join("");

  return { output, ruleCount: policy.rules.length };
}

export function checkFixture(inputSource, policySource) {
  const input = parseJsonSource(inputSource, "input");
  const policy = parsePolicy(policySource);
  const failures = [];

  policy.rules.forEach((rule, index) => {
    const node = resolveNode(input.root, rule.tokens);
    if (!node) {
      failures.push({ kind: "missing", index, pointer: rule.pointer });
    } else if (node.type !== rule.expectedType) {
      failures.push({
        kind: "type",
        index,
        pointer: rule.pointer,
        expectedType: rule.expectedType,
        actualType: node.type,
      });
    } else if (canonicalNode(node) !== rule.replacementCanonical) {
      failures.push({ kind: "replacement", index, pointer: rule.pointer });
    }
  });

  return { ok: failures.length === 0, failures, ruleCount: policy.rules.length };
}

export function pointerInventory(inputSource) {
  const input = parseJsonSource(inputSource, "input");
  const pointers = [];

  function visit(node, pointer) {
    pointers.push({ pointer, type: node.type });
    if (node.type === "object") {
      for (const entry of node.members) {
        visit(entry.value, `${pointer}/${encodePointerToken(entry.key)}`);
      }
    } else if (node.type === "array") {
      for (let index = 0; index < node.items.length; index += 1) {
        visit(node.items[index], `${pointer}/${index}`);
      }
    }
  }

  visit(input.root, "");
  pointers.sort((left, right) => {
    if (left.pointer < right.pointer) return -1;
    if (left.pointer > right.pointer) return 1;
    return 0;
  });
  return { schemaVersion: 1, pointers };
}
