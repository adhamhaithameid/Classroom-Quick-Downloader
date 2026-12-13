#!/usr/bin/env node
/**
 * CRAP report and gate (Change Risk Anti-Patterns).
 *
 *   CRAP(f) = complexity(f)^2 * (1 - coverage(f))^3 + complexity(f)
 *
 * complexity: cyclomatic complexity of the function body (1 + each if,
 *   ?:, case, loop, catch, &&, ||, ??). Nested functions count on their own.
 * coverage: share of the function's own statements that ran, read from an
 *   istanbul coverage-final.json (vitest --coverage.reporter=json).
 *
 * A function with CRAP > threshold (default 30) is a hot spot: complex and
 * weakly tested. The baseline file lists the hot spots that existed when the
 * gate started. The gate fails when a function that is not in the baseline
 * goes over the threshold, or when a baseline function gets more than 5%
 * worse. Fixing a hot spot never fails; run with --update to shrink the
 * baseline. A function is keyed by file, name and its place among functions
 * of the same name in that file, so renaming or moving a hot spot needs an
 * --update in the same change.
 *
 * Usage:
 *   node tools/quality/crap.mjs --coverage <coverage-final.json> --root <dir>
 *     [--baseline <file>] [--threshold 30] [--update] [--json <out>] [--top 20]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const out = { threshold: 30, top: 20, update: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--coverage') out.coverage = next();
    else if (a === '--root') out.root = next();
    else if (a === '--baseline') out.baseline = next();
    else if (a === '--threshold') out.threshold = Number(next());
    else if (a === '--top') out.top = Number(next());
    else if (a === '--json') out.json = next();
    else if (a === '--update') out.update = true;
    else if (a === '--') continue; // pnpm passes a bare -- through
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!out.coverage || !out.root) throw new Error('--coverage and --root are required');
  return out;
}

export function loadTypeScript(fromDir) {
  for (const base of [fromDir, path.join(here, '..', '..', 'extension'), path.join(here, '..', '..', 'cloudflare-worker')]) {
    try {
      return createRequire(path.join(base, 'package.json'))('typescript');
    } catch {
      // try the next workspace
    }
  }
  throw new Error('typescript not found; run pnpm install');
}

export function crapScore(complexity, coverage) {
  return complexity * complexity * Math.pow(1 - coverage, 3) + complexity;
}

const BRANCH_OPERATORS = new Set(['&&', '||', '??']);

/** Return [{ name, startLine, endLine, complexity, start, end }] for one source file. */
export function analyseFunctions(ts, fileName, text) {
  const kind = fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const results = [];
  const isFunctionLike = (n) =>
    ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) ||
    ts.isFunctionExpression(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessor(n) ||
    ts.isSetAccessor(n);

  const nameOf = (n) => {
    if (n.name && ts.isIdentifier(n.name)) return n.name.text;
    if (n.name && (ts.isStringLiteral(n.name) || ts.isPrivateIdentifier(n.name))) return n.name.text;
    if (ts.isConstructorDeclaration(n)) return 'constructor';
    const p = n.parent;
    if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
    if (p && ts.isPropertyAssignment(p) && p.name && 'text' in p.name) return p.name.text;
    if (p && ts.isPropertyDeclaration(p) && p.name && 'text' in p.name) return p.name.text;
    return '(anonymous)';
  };

  const complexityOf = (fn) => {
    let c = 1;
    const walk = (n) => {
      if (n !== fn && isFunctionLike(n)) return; // nested functions score alone
      switch (n.kind) {
        case ts.SyntaxKind.IfStatement:
        case ts.SyntaxKind.ConditionalExpression:
        case ts.SyntaxKind.ForStatement:
        case ts.SyntaxKind.ForInStatement:
        case ts.SyntaxKind.ForOfStatement:
        case ts.SyntaxKind.WhileStatement:
        case ts.SyntaxKind.DoStatement:
        case ts.SyntaxKind.CatchClause:
        case ts.SyntaxKind.CaseClause:
          c++;
          break;
        case ts.SyntaxKind.BinaryExpression:
          if (BRANCH_OPERATORS.has(ts.tokenToString(n.operatorToken.kind))) c++;
          break;
        default:
          break;
      }
      ts.forEachChild(n, walk);
    };
    walk(fn);
    return c;
  };

  // An anonymous function takes the name of the closest named function
  // around it ("render>(anonymous)"), so adding a callback in one function
  // does not renumber the callbacks of every other function in the file.
  const scope = [];
  const visit = (n) => {
    if (isFunctionLike(n) && n.body) {
      const start = sf.getLineAndCharacterOfPosition(n.getStart(sf));
      const end = sf.getLineAndCharacterOfPosition(n.getEnd());
      const own = nameOf(n);
      const parentName = scope.length ? scope[scope.length - 1] : null;
      const name = own === '(anonymous)' && parentName ? `${parentName}>(anonymous)` : own;
      results.push({
        name,
        startLine: start.line + 1,
        endLine: end.line + 1,
        start: n.getStart(sf),
        end: n.getEnd(),
        complexity: complexityOf(n),
      });
      if (own !== '(anonymous)') scope.push(own);
      ts.forEachChild(n, visit);
      if (own !== '(anonymous)') scope.pop();
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return results;
}

/** Coverage of each function's own statements (statements of nested functions excluded). */
export function attachCoverage(functions, fileCoverage) {
  const statements = Object.entries(fileCoverage.statementMap ?? {}).map(([id, loc]) => ({
    line: loc.start.line,
    col: loc.start.column,
    endLine: loc.end.line,
    hits: fileCoverage.s?.[id] ?? 0,
  }));
  const contains = (fn, st) =>
    (st.line > fn.startLine || st.line === fn.startLine) && st.endLine <= fn.endLine && st.line <= fn.endLine;
  // Innermost function owns a statement.
  const sorted = [...functions].sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine));
  const owner = new Map();
  for (const st of statements) {
    const fn = sorted.find((f) => contains(f, st));
    if (fn) owner.set(st, fn);
  }
  for (const fn of functions) {
    const own = statements.filter((st) => owner.get(st) === fn);
    fn.statements = own.length;
    fn.coverage = own.length === 0 ? 1 : own.filter((st) => st.hits > 0).length / own.length;
    fn.crap = crapScore(fn.complexity, fn.coverage);
  }
  return functions;
}

/** Stable key: file + name + ordinal among same-named functions in that file. */
export function keyFunctions(file, functions) {
  const seen = new Map();
  return functions.map((fn) => {
    const n = (seen.get(fn.name) ?? 0) + 1;
    seen.set(fn.name, n);
    return { ...fn, file, key: `${file}::${fn.name}#${n}` };
  });
}

export function analyseCoverageMap(ts, coverageMap, root) {
  const all = [];
  for (const [absFile, fileCoverage] of Object.entries(coverageMap)) {
    if (!/\.(ts|tsx)$/.test(absFile) || absFile.endsWith('.d.ts')) continue;
    if (!existsSync(absFile)) continue;
    const rel = path.relative(root, absFile).split(path.sep).join('/');
    const fns = analyseFunctions(ts, absFile, readFileSync(absFile, 'utf8'));
    attachCoverage(fns, fileCoverage);
    all.push(...keyFunctions(rel, fns));
  }
  return all;
}

export function compareToBaseline(functions, baseline, threshold) {
  const allowed = baseline?.hotspots ?? {};
  const hot = functions.filter((f) => f.crap > threshold);
  const failures = [];
  for (const f of hot) {
    const old = allowed[f.key];
    if (old === undefined) failures.push({ ...f, reason: 'new hot spot' });
    // 5% slack: one flaky statement in a very complex function moves CRAP a lot.
    else if (f.crap > old * 1.05 + 0.5) failures.push({ ...f, reason: `worse than baseline ${old.toFixed(1)}` });
  }
  const fixed = Object.keys(allowed).filter((k) => !hot.some((f) => f.key === k));
  return { hot, failures, fixed };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root);
  const ts = loadTypeScript(root);
  const coverageMap = JSON.parse(readFileSync(args.coverage, 'utf8'));
  const functions = analyseCoverageMap(ts, coverageMap, root);
  const baseline = args.baseline && existsSync(args.baseline)
    ? JSON.parse(readFileSync(args.baseline, 'utf8'))
    : null;
  const { hot, failures, fixed } = compareToBaseline(functions, baseline, args.threshold);

  const summary = {
    functions: functions.length,
    threshold: args.threshold,
    hotspots: hot.length,
    maxCrap: Math.max(0, ...functions.map((f) => f.crap)),
    meanComplexity: functions.reduce((s, f) => s + f.complexity, 0) / Math.max(1, functions.length),
  };
  console.log(`CRAP: ${summary.functions} functions, ${summary.hotspots} over ${args.threshold}, max ${summary.maxCrap.toFixed(1)}, mean complexity ${summary.meanComplexity.toFixed(2)}`);
  for (const f of [...hot].sort((a, b) => b.crap - a.crap).slice(0, args.top)) {
    console.log(`  ${f.crap.toFixed(1).padStart(8)}  cc=${String(f.complexity).padStart(3)} cov=${(f.coverage * 100).toFixed(0).padStart(3)}%  ${f.file}:${f.startLine} ${f.name}`);
  }
  if (args.json) writeFileSync(args.json, JSON.stringify({ summary, hot }, null, 2) + '\n');

  if (args.update) {
    if (!args.baseline) throw new Error('--update needs --baseline');
    const hotspots = Object.fromEntries(
      [...hot].sort((a, b) => a.key.localeCompare(b.key)).map((f) => [f.key, Math.round(f.crap * 10) / 10]),
    );
    writeFileSync(args.baseline, JSON.stringify({ threshold: args.threshold, hotspots }, null, 2) + '\n');
    console.log(`baseline written: ${Object.keys(hotspots).length} hot spots`);
    return;
  }
  if (fixed.length) console.log(`${fixed.length} baseline hot spot(s) are fixed; run with --update to shrink the baseline.`);
  if (failures.length) {
    console.error(`\nCRAP gate failed: ${failures.length} function(s)`);
    for (const f of failures) console.error(`  ${f.crap.toFixed(1)}  ${f.file}:${f.startLine} ${f.name} (${f.reason})`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
