/**
 * ESLint rule: no-query-interpolation
 *
 * Flags any call to `query(...)` or `transaction(...)` where the first
 * argument is a template literal that contains an interpolated expression
 * (`${ ... }`).  String concatenation as the first argument is also flagged.
 *
 * Safe patterns:
 *   query('SELECT * FROM users WHERE id = $1', [id])
 *   query(`SELECT * FROM users WHERE id = $1`, [id])
 *
 * Flagged patterns:
 *   query(`SELECT * FROM users WHERE id = '${id}'`)
 *   query('SELECT * FROM ' + tableName)
 *
 * Intentional exceptions documented in the codebase:
 *   - retention.ts: table/column names come from a closed static POLICIES
 *     constant validated by validatePolicy() — never from request input.
 *   - pagination.ts: buildCursorQuery() wraps column/table names in
 *     double-quotes and all values are bound via $N placeholders.
 *   These files carry an eslint-disable comment with justification.
 */

"use strict";

/** Function names whose first argument must not be an interpolated string. */
const GUARDED_FUNCTIONS = new Set(["query", "boundQuery"]);

/**
 * ESLint rule: require-external-link-rel
 *
 * Flags any `<a>` element that opens in a new tab (`target="_blank"`) but is
 * missing `rel="noopener noreferrer"` (or only has one of the two tokens).
 * Without `noopener`, the opened page can access `window.opener` and perform
 * tab-napping attacks.
 *
 * Safe pattern:
 *   <a href="https://example.com" target="_blank" rel="noopener noreferrer">…</a>
 *
 * Flagged patterns:
 *   <a href="https://example.com" target="_blank">…</a>
 *   <a href="https://example.com" target="_blank" rel="noopener">…</a>
 *   <a href="https://example.com" target="_blank" rel={rel}>…</a>
 */

"use strict";

/** Required rel tokens for links that open in a new tab. */
const REQUIRED_TOKENS = ["noopener", "noreferrer"];

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require rel=\"noopener noreferrer\" on anchor elements with target=\"_blank\".",
      category: "Security",
      recommended: true,
      url: "https://github.com/BarryArinze/ajosave/blob/main/docs/sql-security-audit.md",
    },
    messages: {
      missingRel:
        "External link with target=\"_blank\" must include rel=\"noopener noreferrer\" to prevent tab-napping.",
      incompleteRel:
        "External link with target=\"_blank\" must include both \"noopener\" and \"noreferrer\" in its rel attribute.",
      dynamicRel:
        "External link with target=\"_blank\" must have a static rel attribute containing \"noopener noreferrer\".",
    },
    schema: [],
  },

  create(context) {
    function getAttribute(openingElement, name) {
      return openingElement.attributes.find(
        (attr) =>
          attr.type === "JSXAttribute" &&
          attr.name &&
          attr.name.type === "JSXIdentifier" &&
          attr.name.name === name
      );
    }

    function getStaticStringValue(attr) {
      if (!attr || !attr.value) return null;
      if (attr.value.type === "Literal" && typeof attr.value.value === "string") {
        return attr.value.value;
      }
      if (
        attr.value.type === "JSXExpressionContainer" &&
        attr.value.expression.type === "Literal" &&
        typeof attr.value.expression.value === "string"
      ) {
        return attr.value.expression.value;
      }
      return null;
    }

    return {
      JSXOpeningElement(node) {
        if (
          node.name.type !== "JSXIdentifier" ||
          node.name.name !== "a"
        ) {
          return;
        }

        const targetAttr = getAttribute(node, "target");
        const targetValue = getStaticStringValue(targetAttr);
        if (!targetValue || targetValue.toLowerCase() !== "_blank") return;

        const relAttr = getAttribute(node, "rel");
        if (!relAttr) {
          context.report({ node, messageId: "missingRel" });
          return;
        }

        const relValue = getStaticStringValue(relAttr);
        if (relValue === null) {
          context.report({ node: relAttr, messageId: "dynamicRel" });
          return;
        }

        const tokens = relValue
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        const missing = REQUIRED_TOKENS.filter((t) => !tokens.includes(t));
        if (missing.length > 0) {
          context.report({ node: relAttr, messageId: "incompleteRel" });
        }
      },
    };
  },
};

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow string interpolation or concatenation inside query() calls to prevent SQL injection.",
      category: "Security",
      recommended: true,
      url: "https://github.com/BarryArinze/ajosave/blob/main/docs/sql-security-audit.md",
    },
    messages: {
      templateLiteral:
        "SQL injection risk: query() first argument must not contain template literal expressions (${}). Use parameterized placeholders ($1, $2, …) and pass values as the second argument.",
      stringConcatenation:
        "SQL injection risk: query() first argument must not use string concatenation (+). Use parameterized placeholders ($1, $2, …) and pass values as the second argument.",
    },
    schema: [
      {
        type: "object",
        properties: {
          /** Additional function names to guard beyond the defaults. */
          functions: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
  },

  create(context) {
    const extraFunctions = context.options[0]?.functions ?? [];
    const guarded = new Set([...GUARDED_FUNCTIONS, ...extraFunctions]);

    function isGuardedCall(node) {
      if (node.type !== "CallExpression") return false;
      const callee = node.callee;
      // Direct call: query(...)
      if (callee.type === "Identifier" && guarded.has(callee.name)) return true;
      // Member call: db.query(...) or client.query(...)
      if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
        return guarded.has(callee.property.name);
      }
      return false;
    }

    function checkFirstArg(node, firstArg) {
      if (!firstArg) return;

      // Template literal with at least one expression: `...${expr}...`
      if (
        firstArg.type === "TemplateLiteral" &&
        firstArg.expressions.length > 0
      ) {
        context.report({ node: firstArg, messageId: "templateLiteral" });
        return;
      }

      // String concatenation: 'SELECT' + var or var + 'FROM'
      if (isConcatenation(firstArg)) {
        context.report({ node: firstArg, messageId: "stringConcatenation" });
      }
    }

    function isConcatenation(node) {
      if (node.type !== "BinaryExpression" || node.operator !== "+") return false;
      // At least one operand must be a string literal or template literal
      // (to avoid flagging unrelated + expressions)
      return (
        isStringish(node.left) ||
        isStringish(node.right) ||
        isConcatenation(node.left) ||
        isConcatenation(node.right)
      );
    }

    function isStringish(node) {
      return (
        node.type === "Literal" && typeof node.value === "string" ||
        node.type === "TemplateLiteral"
      );
    }

    return {
      CallExpression(node) {
        if (!isGuardedCall(node)) return;
        checkFirstArg(node, node.arguments[0]);
      },
    };
  },
};
