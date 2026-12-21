/** 入口单文件静态约束：只允许入口自身与 Node 运行时内建模块，不引用包外/本地文件。 */

import { isBuiltin } from 'node:module';

const ID_START = /[A-Za-z_$\u0080-\uffff]/;
const ID_PART = /[A-Za-z0-9_$\u0080-\uffff]/;
const LINE_BREAK = /[\r\n\u2028\u2029]/;
const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };
const REGEX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'in', 'of', 'yield', 'await',
]);
const REGEX_PUNCT = new Set([
  '(', ',', '=', ':', '[', '{', '!', '&', '|', '?', ';', '+', '-', '*', '%', '~', '^', '<', '>',
]);

function skipWhitespace(source, start) {
  let i = start;
  while (i < source.length && /\s/.test(source[i])) i += 1;
  return i;
}

function skipComment(source, start) {
  if (source[start + 1] === '/') {
    const end = source.indexOf('\n', start + 2);
    return end < 0 ? source.length : end + 1;
  }
  const end = source.indexOf('*/', start + 2);
  return end < 0 ? source.length : end + 2;
}

function skipRegexFlags(source, start) {
  let i = start;
  while (i < source.length && /[a-z]/i.test(source[i])) i += 1;
  return i;
}

function updateRegexClass(ch, inClass) {
  if (ch === '[') return true;
  if (ch === ']') return false;
  return inClass;
}

function regexStopIndex(source, index, ch, inClass) {
  if (ch === '/' && !inClass) return skipRegexFlags(source, index + 1);
  if (ch === '\n' || ch === '\r') return index;
  return undefined;
}

function skipRegexBody(source, start, inClass) {
  let index = start;
  let characterClass = inClass;
  while (index < source.length) {
    const ch = source[index];
    if (ch === '\\') {
      index += 2;
      continue;
    }
    const nextClass = updateRegexClass(ch, characterClass);
    const stop = regexStopIndex(source, index, ch, nextClass);
    if (stop !== undefined) return stop;
    characterClass = nextClass;
    index += 1;
  }
  return source.length;
}

function skipRegex(source, start) {
  return skipRegexBody(source, start + 1, false);
}

function readEscape(source, start) {
  const next = source[start + 1];
  if (next === '\n') return { value: '', next: start + 2 };
  if (next === '\r') return { value: '', next: start + (source[start + 2] === '\n' ? 3 : 2) };
  return { value: ESCAPES[next] ?? next ?? '', next: start + 2 };
}

function readString(source, start) {
  const quote = source[start];
  let i = start + 1;
  let value = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      const escaped = readEscape(source, i);
      value += escaped.value;
      i = escaped.next;
      continue;
    }
    if (ch === quote) return { value, end: i + 1 };
    value += ch;
    i += 1;
  }
  return { value, end: i };
}

function readTemplate(source, start) {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (source[i] === '`') return i + 1;
    i += 1;
  }
  return source.length;
}

function isRegexContext(previous) {
  if (!previous) return true;
  if (previous.type === 'punct') return REGEX_PUNCT.has(previous.value);
  return REGEX_KEYWORDS.has(previous.value);
}

function readIdentifierToken(source, start) {
  let end = start + 1;
  while (end < source.length && ID_PART.test(source[end])) end += 1;
  return { token: { type: 'id', value: source.slice(start, end) }, next: end };
}

function readQuotedToken(source, start, quote) {
  const { value, end } = readString(source, start);
  return { token: { type: 'string', value, quote }, next: end };
}

function readTemplateToken(source, start) {
  const end = readTemplate(source, start);
  return { token: { type: 'template', value: source.slice(start + 1, end - 1) }, next: end };
}

function readSlashToken(source, start, previous) {
  if (source[start + 1] === '/' || source[start + 1] === '*') {
    return { token: null, next: skipComment(source, start) };
  }
  if (!isRegexContext(previous)) {
    return { token: { type: 'punct', value: '/' }, next: start + 1 };
  }
  const end = skipRegex(source, start);
  return { token: { type: 'regex', value: source.slice(start, end) }, next: end };
}

function readToken(source, start, previous) {
  const ch = source[start];
  if (/\s/.test(ch)) return { token: null, next: skipWhitespace(source, start + 1) };
  if (ch === '/' ) return readSlashToken(source, start, previous);
  if (ch === "'" || ch === '"') return readQuotedToken(source, start, ch);
  if (ch === '`') return readTemplateToken(source, start);
  if (ID_START.test(ch)) return readIdentifierToken(source, start);
  return { token: { type: 'punct', value: ch }, next: start + 1 };
}

function tokenize(source) {
  const tokens = [];
  let index = 0;
  let previous = null;
  let lineBreakBefore = false;
  while (index < source.length) {
    const start = index;
    const { token, next } = readToken(source, index, previous);
    index = next;
    if (!token) {
      if (LINE_BREAK.test(source.slice(start, index))) lineBreakBefore = true;
      continue;
    }
    token.lineBreakBefore = lineBreakBefore;
    lineBreakBefore = false;
    tokens.push(token);
    previous = token;
  }
  return tokens;
}

function violation(code, message, specifier) {
  if (specifier === undefined) return { code, message };
  return { code, message, specifier };
}

function checkSpecifier(specifier, violations) {
  if (isBuiltin(specifier)) return;
  violations.push(
    violation(
      'ENTRY_LOCAL_DEPENDENCY',
      '入口只能引用自身与 Node 运行时内建模块，禁止引用本地/包外文件',
      specifier,
    ),
  );
}

function isPunct(token, value) {
  return token?.type === 'punct' && token.value === value;
}

function firstImportSpecifier(tokens, start) {
  const next = tokens[start + 1];
  if (next?.type === 'string') return next;
  return findFromSpecifier(tokens, start + 1);
}

function isStatementBoundary(token) {
  if (isPunct(token, ';')) return true;
  return token.type === 'id' && (token.value === 'import' || token.value === 'export');
}

function isMemberAccess(tokens, index) {
  const previous = tokens[index - 1];
  if (isPunct(previous, '#')) return true;
  if (!isPunct(previous, '.')) return false;
  return !isPunct(tokens[index - 2], '.');
}

function isPropertyKey(tokens, index) {
  const previous = tokens[index - 1];
  if (!isPunct(tokens[index + 1], ':')) return false;
  if (!previous) return true;
  if (previous.type !== 'punct') return false;
  return previous.value === '{' || previous.value === ',' || previous.value === ';' || previous.value === '}';
}

function matchingParenIndex(tokens, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    if (isPunct(tokens[index], '(')) depth += 1;
    if (isPunct(tokens[index], ')')) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function isFunctionName(tokens, index) {
  const previous = tokens[index - 1];
  if (previous?.type === 'id' && previous.value === 'function') return true;
  const beforeStar = tokens[index - 2];
  return isPunct(previous, '*') && beforeStar?.type === 'id' && beforeStar.value === 'function';
}

function isMethodDefinition(tokens, index) {
  if (!isPunct(tokens[index + 1], '(')) return false;
  if (isFunctionName(tokens, index)) return false;
  const close = matchingParenIndex(tokens, index + 1);
  const body = close >= 0 ? tokens[close + 1] : null;
  return isPunct(body, '{') && !body.lineBreakBefore;
}

function isLiteralPropertyContext(tokens, index) {
  return isPropertyKey(tokens, index) || isMethodDefinition(tokens, index);
}

function isImportExportPropertyContext(tokens, index) {
  if (isMemberAccess(tokens, index) || isLiteralPropertyContext(tokens, index)) return true;
  return isPunct(tokens[index + 1], '=');
}

function isModuleFrom(tokens, index) {
  const current = tokens[index];
  if (current.type !== 'id' || current.value !== 'from') return false;
  if (isMemberAccess(tokens, index)) return false;
  return tokens[index + 1]?.type === 'string';
}

function findFromSpecifier(tokens, start) {
  let depth = 0;
  for (let index = start; index < tokens.length; index += 1) {
    const current = tokens[index];
    if (isPunct(current, '{')) depth += 1;
    if (isPunct(current, '}')) depth = Math.max(0, depth - 1);
    if (depth > 0) continue;
    if (isStatementBoundary(current)) return null;
    if (isModuleFrom(tokens, index)) return tokens[index + 1];
  }
  return null;
}

function checkImportToken(tokens, index, violations) {
  if (isImportExportPropertyContext(tokens, index)) return;
  const next = tokens[index + 1];
  if (isPunct(next, '.')) {
    violations.push(violation('ENTRY_IMPORT_META', '入口禁止使用 import.meta 访问本地路径'));
    return;
  }
  if (isPunct(next, '(')) {
    violations.push(violation('ENTRY_DYNAMIC_IMPORT', '入口禁止动态 import()'));
    return;
  }
  const specifier = firstImportSpecifier(tokens, index);
  if (specifier) checkSpecifier(specifier.value, violations);
}

function checkExportToken(tokens, index, violations) {
  if (isImportExportPropertyContext(tokens, index)) return;
  const specifier = findFromSpecifier(tokens, index + 1);
  if (specifier) checkSpecifier(specifier.value, violations);
}

function checkRequireToken(token, tokens, index, violations) {
  if (token.value !== 'require') return;
  if (!isPunct(tokens[index + 1], '(')) return;
  if (isLiteralPropertyContext(tokens, index)) return;
  violations.push(violation('ENTRY_REQUIRE', '入口禁止使用 require()'));
}

function checkDynamicModuleToken(token, tokens, index, violations) {
  if (!['createRequire', 'getBuiltinModule'].includes(token.value)) return;
  if (isLiteralPropertyContext(tokens, index)) return;
  violations.push(violation('ENTRY_DYNAMIC_MODULE', `入口禁止使用 ${token.value} 动态加载模块`));
}

function checkIdentifierToken(token, tokens, index, violations) {
  if (token.value === 'import') checkImportToken(tokens, index, violations);
  if (token.value === 'export') checkExportToken(tokens, index, violations);
  checkRequireToken(token, tokens, index, violations);
  checkDynamicModuleToken(token, tokens, index, violations);
}

function uniqueViolations(violations) {
  const seen = new Set();
  const unique = [];
  for (const item of violations) {
    const key = `${item.code}\u0000${item.specifier ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

export function scanEntrySource(source) {
  const tokens = tokenize(String(source ?? ''));
  const violations = [];
  tokens.forEach((token, index) => {
    if (token.type === 'id') checkIdentifierToken(token, tokens, index, violations);
  });
  return { ok: violations.length === 0, violations: uniqueViolations(violations) };
}
