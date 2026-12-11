// Fails when code lacks in-code documentation (the rules are in CLAUDE.md). Part of `npm run lint`.
//
//   node scripts/check-docs.mjs   (from anywhere; checks every file git tracks or would track)
//
// It checks that documentation is present, not that it is true: a stale comment passes.
//
// Required:
// - TypeScript / JavaScript: a `/** */` comment on functions, classes, interfaces, types, enums, their
//   members, function-valued constants, exported constants and every top-level constant of product code.
// - Swift, Kotlin, Java: `///` or `/** */` on types, functions and properties, including private
//   ones. Locals, primary constructor parameters, enum cases and test functions are exempt.
// - Scripts, JavaScript, build files, CI workflows and Maestro flows: a header comment.
//
// Swift, Kotlin and Java are scanned line by line with brace tracking, not parsed. A declaration
// must start its line (after annotations and modifiers) to be seen.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** Written by the Capacitor CLI, so edits would be lost. */
const GENERATED = /(^|\/)(capacitor\.(settings|build)\.gradle$|CapApp-SPM\/)/;

/** Directories whose top-level constants are part of the product and need a comment. */
const PRODUCT = /^((example-app|demo-app|packages\/assistant)\/)?src\/(?!__tests__)/;

/** Whether the file must start with a header comment. */
function needsHeader(path) {
  return /\.(mjs|cjs|js|gradle|podspec|pro|ya?ml)$|(^|\/)Package\.swift$|\.config\.ts$|\.test\.ts$/.test(path);
}

/** Whether a header comment is present: before the first step of a Maestro flow, else near the top. */
function hasHeader(path, text) {
  if (path.startsWith('.maestro/')) return /^\s*#/m.test(text.split(/^- /m)[0]);
  const comment = /\.(ya?ml|podspec|pro)$/.test(path) ? /^\s*#/ : /^\s*(\/\/|\/\*)/;
  return text
    .split('\n')
    .slice(0, 10)
    .some((line) => comment.test(line));
}

/** Undocumented declarations in TypeScript or JavaScript, found with the compiler's parser. */
function checkScript(path, text) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const missing = [];
  let checked = 0;
  /** Counts `node` and records it when no `/** *\/` comment precedes it. */
  const requireDoc = (node, name) => {
    checked++;
    const comments = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
    if (comments.some(({ pos }) => text.startsWith('/**', pos))) return;
    missing.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, name });
  };
  /** Visits every node, requiring documentation on the declarations listed in the header. */
  const visit = (node) => {
    const name = node.name?.getText(source);
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node)
    ) {
      requireDoc(node, name ?? 'default export');
    } else if (
      (ts.isClassElement(node) && ts.isClassLike(node.parent) && !ts.isSemicolonClassElement(node)) ||
      (ts.isTypeElement(node) && ts.isInterfaceDeclaration(node.parent))
    ) {
      requireDoc(node, name ?? 'constructor');
    } else if (ts.isVariableStatement(node)) {
      const [declaration] = node.declarationList.declarations;
      const value = declaration.initializer;
      const isFunction = value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
      const exported = node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      if (isFunction || exported || (ts.isSourceFile(node.parent) && PRODUCT.test(path))) {
        requireDoc(node, declaration.name.getText(source));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { checked, missing };
}

/** A declaration at the start of a line, per language; the last group is its keyword or name. */
const DECLARATION = {
  swift:
    /^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|final|override|static|weak|lazy|nonisolated|mutating|convenience|required|private\(set\))\s+)*(?:class\s+(?=func|var))?(func|class|struct|enum|protocol|extension|actor|typealias|var|let|init|subscript)\b\s*([\w.]*)/,
  kt: /^\s*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|open|final|abstract|override|data|sealed|enum|inner|value|annotation|companion|const|lateinit|inline|suspend|operator|infix)\s+)*(fun|class|interface|object|typealias|val|var|constructor)\b\s*(?:<[^>]*>\s*)?([\w.]*)/,
  java: /^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?=(?:public|protected|private|static|abstract|final|class|interface|enum|record)\b)(?:(?:public|protected|private|static|abstract|final|synchronized)\s+)*()([\w<>[\], ]+?)\s*(?=[({;=]|extends|implements|$)/,
};

/** Comments and string literals, which must not affect brace counting. */
const NOT_CODE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'|`[^`\n]*`/g;

/** Whether the line above `index` (skipping annotation lines) ends a documentation comment. */
function isDocumented(lines, index) {
  let above = index - 1;
  while (above >= 0 && /^\s*@[\w.]+(\(.*\))?\s*$/.test(lines[above])) above--;
  if (above < 0) return false;
  if (/^\s*\/\/\//.test(lines[above])) return true;
  if (!/\*\/\s*$/.test(lines[above])) return false;
  while (above > 0 && !lines[above].includes('/*')) above--;
  return lines[above].includes('/**');
}

/** Undocumented types, functions and properties in Swift, Kotlin or Java. */
function checkNative(path, text, language) {
  const lines = text.split('\n');
  const code = text.replace(NOT_CODE, (match) => match.replace(/[^\n]/g, ' ')).split('\n');
  const isTestFile = /(^|\/)(test|Tests|androidTest)\//.test(path);
  const missing = [];
  let checked = 0;
  /** One entry per open brace: whether it holds members (`true`) or statements (`false`). */
  const scopes = [];
  let parentheses = 0;
  let header = '';

  code.forEach((line, index) => {
    const match = DECLARATION[language].exec(line);
    // Declarations inside a function or closure body are locals.
    if (match && parentheses === 0 && scopes.at(-1) !== false) {
      const [, keyword, name] = match;
      // `@Test` may be on this line or on any annotation line above it.
      let above = index - 1;
      while (above >= 0 && /^\s*@(?!Test\b)[\w.]+(\(.*\))?\s*$/.test(lines[above])) above--;
      const annotated = /@Test\b/.test(line) || /^\s*@Test\b/.test(lines[above] ?? '');
      const isTest = annotated || (isTestFile && keyword === 'func' && name.startsWith('test'));
      if (!isTest) {
        checked++;
        if (!isDocumented(lines, index)) missing.push({ line: index + 1, name: name || keyword });
      }
    }
    for (const char of line) {
      if (char === '(') parentheses++;
      else if (char === ')') parentheses--;
      if (char === '{') {
        const holdsMembers =
          /\b(class|struct|enum|protocol|extension|actor|interface|object|record)\b/.test(header) &&
          !/\b(fun|func)\s+[\w`<]/.test(header);
        scopes.push(holdsMembers);
        header = '';
      } else if (char === '}') {
        scopes.pop();
        header = '';
      } else {
        header += char;
      }
    }
    header += ' ';
  });

  // Fail closed: an unbalanced count means declarations may have been skipped.
  if (scopes.length || parentheses) missing.push({ line: lines.length, name: 'unbalanced braces: not checked' });
  return { checked, missing };
}

/**
 * Checks one file. `path` is repository-relative and selects the rules. Returns the number of
 * declarations checked and what is missing, each with a 1-based line.
 */
export function checkSource(path, text) {
  if (GENERATED.test(path)) return { checked: 0, missing: [] };
  const language = /\.(swift|kt|java)$/.exec(path)?.[1];
  let result = { checked: 0, missing: [] };
  if (/\.(tsx?|mjs|cjs|js)$/.test(path)) result = checkScript(path, text);
  else if (language && !path.endsWith('Package.swift')) result = checkNative(path, text, language);
  if (needsHeader(path) && !hasHeader(path, text)) result.missing.unshift({ line: 1, name: 'header comment' });
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((path) => /\.(tsx?|mjs|cjs|js|swift|kt|java|gradle|podspec|pro|ya?ml)$/.test(path))
    .filter((path) => !/\/assets\/|\/res\//.test(path) && existsSync(root + path));
  let checked = 0;
  const problems = files.flatMap((path) => {
    const result = checkSource(path, readFileSync(root + path, 'utf8'));
    checked += result.checked;
    return result.missing.map(({ line, name }) => `${path}:${line} ${name}`);
  });
  if (problems.length) {
    console.error(`Missing documentation (see CLAUDE.md):\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(`docs check passed (${files.length} files, ${checked} declarations)`);
}
