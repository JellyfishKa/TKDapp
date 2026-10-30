#!/usr/bin/env node
/**
 * 0.8.9 «Оформление»: turns module-level style sheets into theme-aware ones (see src/ui/UiTheme.tsx makeStyles).
 *
 *   const s = StyleSheet.create({ … colors.ink … });           const useStyles = makeStyles(({ colors }) => ({ … colors.ink … }));
 *   function Screen() { return <Text style={s.title} />; }  →  function Screen() { const s = useStyles(); return <Text style={s.title} />; }
 *
 * - A sheet named `s` becomes `useStyles`, any other `name` becomes `useName` (exported sheets keep being exported,
 *   and files that import them get the hook instead).
 * - Inside a sheet, light-theme hex literals of known palette colours become palette tokens (HEX_TOKENS below).
 * - `colors.x` used in a component outside a sheet reads the palette from the theme: `const { colors } = useUiTheme();`
 *   (merged into an existing `const { … } = useUiTheme();`).
 * - What it cannot do safely is listed as MANUAL: sheets or `colors` used by non-components (no hooks there), class
 *   components, module-level code, expression-bodied arrows, hex colours it does not know.
 * - Files with the comment `themed-styles-codemod: skip` are left alone. Running it again changes nothing.
 *
 * Usage: node scripts/themed-styles-codemod.js [--dry] [files…]   (default: every tracked .tsx outside e2e/)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ts = require('typescript');

const ROOT = process.env.CODEMOD_ROOT || path.resolve(__dirname, '..');
const UI_DIR = path.join(ROOT, 'src', 'ui');

/** Light-theme literals → palette token, per style property group. Anything else is reported. */
const HEX_TOKENS = {
  background: { '#FFFFFF': 'card', '#FFF': 'card', '#F3F5F7': 'page', '#F4F6F8': 'page', '#F3F6F8': 'page', '#F4F7F9': 'page', '#FAFBFC': 'page', '#EDF1F3': 'page', '#EEF4F6': 'page', '#F1F1F1': 'page', '#E8F2F5': 'infoBg', '#FFF0EE': 'dangerBg', '#FFF6F5': 'dangerBg', '#E3F4E8': 'successBg', '#FEF2DA': 'warningBg' },
  text: { '#15293B': 'ink', '#5B6B78': 'muted', '#5C6E7D': 'muted', '#5B5B5B': 'muted', '#4E5E6B': 'muted', '#9D342A': 'danger', '#A3362B': 'danger', '#1F6B36': 'success', '#1F6B3A': 'success', '#7B5719': 'warning', '#8A5A00': 'warning' },
  border: { '#D7E0E5': 'line', '#EDF1F3': 'line', '#D5DFE5': 'line', '#DCE3E8': 'line', '#E8EDF0': 'line', '#CCD8DE': 'lineStrong', '#B9C5CD': 'lineStrong', '#9D342A': 'danger', '#C9574B': 'danger' },
};
const PROPERTY_GROUP = { backgroundColor: 'background', color: 'text', borderColor: 'border', borderBottomColor: 'border', borderTopColor: 'border', borderLeftColor: 'border', borderRightColor: 'border' };

/** A file that must keep static styles (e.g. the error screen, which must not depend on the theme) carries this comment. */
const SKIP_MARKER = 'themed-styles-codemod: skip';
const hookName = name => name === 's' ? 'useStyles' : `use${name[0].toUpperCase()}${name.slice(1)}`;
const isComponentOrHook = name => /^[A-Z]/.test(name) || /^use[A-Z]/.test(name);

function trackedFiles() {
  return execFileSync('git', ['ls-files', '*.tsx'], { cwd: ROOT }).toString().trim().split('\n').filter(file => file && !file.startsWith('e2e/'));
}

function parse(file, text) { return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
const isCallOf = (node, source, callee) => !!node && ts.isCallExpression(node) && node.expression.getText(source) === callee;
const isExported = statement => !!statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);

/** Top-level `const NAME = StyleSheet.create({…})` declarations. */
function findSheets(source) {
  return source.statements.filter(ts.isVariableStatement).flatMap(statement => statement.declarationList.declarations
    .filter(declaration => ts.isIdentifier(declaration.name) && isCallOf(declaration.initializer, source, 'StyleSheet.create'))
    .map(declaration => ({ name: declaration.name.text, exported: isExported(statement), call: declaration.initializer, statement })));
}

/** Does `node` read the identifier `name` (as a value, not a property key, not shadowed by a parameter)? */
function readsIdentifier(node, name, skip = () => false) {
  let found = false;
  const visit = current => {
    if (found || skip(current) || shadows(current, name)) return;
    if (ts.isIdentifier(current) && current.text === name && isValueReference(current)) { found = true; return; }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}
const shadows = (node, name) => ts.isFunctionLike(node) && !!node.parameters?.some(parameter => bindsName(parameter.name, name));
function bindsName(binding, name) {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements?.some(element => !ts.isOmittedExpression(element) && bindsName(element.name, name)) || false;
}
/** Parents where the identifier is the declared or accessed name, not a read of a variable. */
const NAME_POSITIONS = [ts.isPropertyAccessExpression, ts.isPropertyAssignment, ts.isPropertySignature, ts.isMethodDeclaration, ts.isVariableDeclaration];
const NEVER_VALUES = [ts.isImportSpecifier, ts.isExportSpecifier, ts.isJsxAttribute, ts.isTypeReferenceNode, ts.isQualifiedName];
function isValueReference(identifier) {
  const parent = identifier.parent;
  if (NEVER_VALUES.some(is => is(parent))) return false;
  return !(NAME_POSITIONS.some(is => is(parent)) && parent.name === identifier);
}

/** The function inside an initializer: `() => …`, `function () …`, or the first one passed to a call (memo, forwardRef). */
function innerFunction(expression) {
  if (!expression) return null;
  if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return expression;
  if (!ts.isCallExpression(expression)) return null;
  for (const argument of expression.arguments) { const inner = innerFunction(argument); if (inner) return inner; }
  return null;
}

/** Top-level functions as { name, fn }; hooks made by makeStyles (an earlier run) are not functions to change. */
function topLevelFunctions(source) {
  return source.statements.flatMap(statement => {
    if (ts.isFunctionDeclaration(statement)) return statement.body ? [{ name: statement.name?.text || 'default', fn: statement }] : [];
    if (!ts.isVariableStatement(statement)) return [];
    return statement.declarationList.declarations
      .filter(declaration => ts.isIdentifier(declaration.name) && !isCallOf(declaration.initializer, source, 'makeStyles'))
      .map(declaration => ({ name: declaration.name.text, fn: innerFunction(declaration.initializer) }))
      .filter(({ fn }) => fn);
  });
}

function lineOf(source, node) { return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1; }
const within = ranges => node => ranges.some(([start, end]) => node.getStart() >= start && node.getEnd() <= end);

/** Statement to insert at the top of a block body, indented like the first statement. */
function insertAtTop(text, block, line) {
  const open = block.getStart() + 1;
  const first = block.statements[0];
  if (!first || !text.slice(open, first.getStart()).includes('\n')) return { pos: open, end: open, text: ` ${line}` };
  const indent = text.slice(text.lastIndexOf('\n', first.getStart()) + 1, first.getStart());
  return { pos: open, end: open, text: `\n${indent}${line}` };
}

/** 1. A sheet → a makeStyles factory; known light-theme hex literals → palette tokens. */
function convertSheet(ctx, sheet) {
  const object = sheet.call.arguments[0];
  let mapped = 0;
  const visit = node => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer) && /^#[0-9a-fA-F]{3,6}$/.test(node.initializer.text)) mapped += mapHexLiteral(ctx, sheet, node);
    ts.forEachChild(node, visit);
  };
  visit(object);
  const usesColors = mapped > 0 || readsIdentifier(object, 'colors');
  ctx.edits.push({ pos: sheet.statement.getStart(), end: object.getStart(), text: `${sheet.exported ? 'export ' : ''}const ${hookName(sheet.name)} = makeStyles(${usesColors ? '({ colors })' : '()'} => (` });
  ctx.edits.push({ pos: object.getEnd(), end: sheet.call.getEnd(), text: '))' });
}
function mapHexLiteral(ctx, sheet, node) {
  const property = node.name.getText(ctx.source);
  const token = HEX_TOKENS[PROPERTY_GROUP[property]]?.[node.initializer.text.toUpperCase()];
  if (token) { ctx.edits.push({ pos: node.initializer.getStart(), end: node.initializer.getEnd(), text: `colors.${token}` }); return 1; }
  if (property !== 'shadowColor') ctx.manual(`line ${lineOf(ctx.source, node)}: unmapped colour ${property}: '${node.initializer.text}' in sheet ${sheet.name}`);
  return 0;
}

/** 2. A top-level component that reads a sheet (local or imported) gets the hook; one that reads `colors` gets the theme palette. */
function addHooks(ctx, { name, fn }) {
  const { usedSheets, outsideColors } = hookUsage(ctx, fn);
  if (!usedSheets.length && !outsideColors) return;
  const problem = hookProblem(name, fn, outsideColors);
  if (problem) { ctx.manual(`line ${lineOf(ctx.source, fn)}: ${name}${problem} ${[...usedSheets, ...(outsideColors ? ['colors'] : [])].join(', ')}`); ctx.colorsLeft ||= outsideColors; }
  if (problem && !problem.startsWith(' reads colors in its parameters')) return;
  const lines = usedSheets.map(sheet => `const ${sheet} = ${hookName(sheet)}();`);
  if (outsideColors) lines.push(...paletteLine(ctx, fn.body));
  for (const line of lines) ctx.edits.push(insertAtTop(ctx.text, fn.body, line));
}
/**
 * Which sheets and whether the theme palette a function needs. Idempotent: a component that already declares the sheet
 * or `colors` (an earlier run) needs nothing; a function that takes the name as its own parameter (e.g.
 * `tone(colors, …)`) is not a reader of the module's one.
 */
function hookUsage(ctx, fn) {
  const needs = (name, reads) => !shadows(fn, name) && reads && !declaresAtTop(fn.body, name);
  return {
    usedSheets: ctx.sheetNames.filter(sheet => needs(sheet, readsIdentifier(fn.body, sheet))),
    outsideColors: needs('colors', readsIdentifier(fn.body, 'colors', ctx.insideSheet) || parametersRead(fn, 'colors')),
  };
}
function hookProblem(name, fn, outsideColors) {
  if (!isComponentOrHook(name)) return '() is not a component but reads';
  if (!ts.isBlock(fn.body)) return ' has an expression body; add the hooks by hand for';
  if (outsideColors && parametersRead(fn, 'colors')) return ' reads colors in its parameters; also check';
  return null;
}
/** `const { colors } = useUiTheme();`, or `colors` added to an existing `const { … } = useUiTheme();`. */
function paletteLine(ctx, body) {
  const existing = body.statements.find(statement => ts.isVariableStatement(statement) && /^const \{[^}]*\} = useUiTheme\(\);$/.test(statement.getText(ctx.source)));
  if (!existing) { ctx.needsUiTheme = true; return ['const { colors } = useUiTheme();']; }
  let at = existing.getStart() + existing.getText().indexOf('}');
  while (ctx.text[at - 1] === ' ') at--;
  ctx.edits.push({ pos: at, end: at, text: ', colors' });
  return [];
}

const parametersRead = (fn, name) => fn.parameters.some(parameter => readsIdentifier(parameter, name));

function declaresAtTop(body, name) {
  return ts.isBlock(body) && body.statements.some(statement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => bindsName(declaration.name, name)));
}

/** 3. Reads outside any top-level function and outside sheets: classes and module-level code are left to a person. */
function reportModuleReads(ctx, functions) {
  const insideFunction = within(functions.map(({ fn }) => [fn.getStart(), fn.getEnd()]));
  const notModuleCode = node => ts.isImportDeclaration(node) || insideFunction(node) || ctx.insideSheet(node) || isCallOf(node, ctx.source, 'makeStyles');
  const visit = node => {
    if (ts.isClassDeclaration(node)) { reportClass(ctx, node); return; }
    if (notModuleCode(node)) return;
    if (ts.isIdentifier(node)) reportModuleRead(ctx, node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(ctx.source, visit);
}
function reportModuleRead(ctx, identifier) {
  const watched = ctx.sheetNames.includes(identifier.text) || identifier.text === 'colors';
  if (!watched || !isValueReference(identifier)) return;
  ctx.manual(`line ${lineOf(ctx.source, identifier)}: module-level read of ${identifier.text}`);
  ctx.colorsLeft ||= identifier.text === 'colors';
}
function reportClass(ctx, node) {
  const used = [...ctx.sheetNames, 'colors'].filter(name => readsIdentifier(node, name));
  if (!used.length) return;
  ctx.manual(`line ${lineOf(ctx.source, node)}: class ${node.name?.text} reads ${used.join(', ')}; move the render into a function component`);
  ctx.colorsLeft = true;
}

function transformFile(file, importedSheets, report) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (text.includes(SKIP_MARKER)) return null;
  const source = parse(file, text);
  const sheets = findSheets(source);
  const ctx = {
    file, text, source, edits: [], sheetNames: [...sheets.map(sheet => sheet.name), ...importedSheets], needsUiTheme: false, colorsLeft: false,
    insideSheet: within(sheets.map(sheet => [sheet.call.getStart(), sheet.call.getEnd()])), manual: message => report.push(`${file}: ${message}`),
  };
  for (const sheet of sheets) convertSheet(ctx, sheet);
  const functions = topLevelFunctions(source);
  for (const fn of functions) addHooks(ctx, fn);
  reportModuleReads(ctx, functions);
  if (!ctx.edits.length) return null;
  // 4. Imports.
  ctx.edits.push(...importEdits(ctx, { usesMakeStyles: sheets.length > 0, importedSheets }));
  return applyEdits(text, ctx.edits);
}

/** Keeps an alphabetical import list alphabetical (case-insensitive); otherwise the name goes before the first larger one. */
function insertSorted(names, name) {
  const index = names.findIndex(existing => existing.toLowerCase() > name.toLowerCase());
  names.splice(index < 0 ? names.length : index, 0, name);
}

function relativeModule(file, target) {
  const relative = path.relative(path.dirname(path.join(ROOT, file)), target).split(path.sep).join('/');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

/** The import that should carry makeStyles / useUiTheme: the ui index (outside src/ui) or ./UiTheme (inside). */
function hookImportTarget(ctx, imports, inUi) {
  const directory = path.dirname(path.join(ROOT, ctx.file));
  return imports.find(declaration => {
    const specifier = declaration.moduleSpecifier.text;
    return inUi ? specifier === './UiTheme' : path.resolve(directory, specifier) === UI_DIR;
  });
}

function importEdits(ctx, { usesMakeStyles, importedSheets }) {
  const inUi = path.dirname(path.join(ROOT, ctx.file)) === UI_DIR;
  const wanted = [...(usesMakeStyles ? ['makeStyles'] : []), ...(ctx.needsUiTheme ? ['useUiTheme'] : [])];
  const imports = ctx.source.statements.filter(ts.isImportDeclaration);
  const target = hookImportTarget(ctx, imports, inUi);
  const dropStyleSheet = usesMakeStyles && !/StyleSheet\.(?!create\b)/.test(ctx.text);
  const edits = imports.map(declaration => rewriteImport(ctx, declaration, { add: declaration === target ? wanted : [], importedSheets, dropStyleSheet })).filter(Boolean);
  if (!target && wanted.length) {
    const last = imports[imports.length - 1];
    edits.push({ pos: last.getEnd(), end: last.getEnd(), text: `\nimport { ${wanted.join(', ')} } from '${inUi ? './UiTheme' : relativeModule(ctx.file, UI_DIR)}';` });
  }
  return edits;
}

/** One import line: drop `colors` (now read from the theme) and an unused StyleSheet, add hooks, rename imported sheets. */
function rewriteImport(ctx, declaration, options) {
  const named = declaration.importClause?.namedBindings;
  if (!named || !ts.isNamedImports(named)) return null;
  const names = named.elements.map(element => element.getText(ctx.source));
  const next = nextImportNames(ctx, declaration, names, options);
  if (next.join(',') === names.join(',')) return null;
  if (!next.length && !declaration.importClause.name) return { pos: declaration.getFullStart(), end: declaration.getEnd(), text: '' };
  return { pos: named.getStart(), end: named.getEnd(), text: `{ ${next.join(', ')} }` };
}
function nextImportNames(ctx, declaration, names, { add, importedSheets, dropStyleSheet }) {
  const fromReactNative = declaration.moduleSpecifier.text === 'react-native';
  const dropped = name => (name === 'colors' && !ctx.colorsLeft) || (name === 'StyleSheet' && dropStyleSheet && fromReactNative);
  const next = names.filter(name => !dropped(name));
  for (const name of add) if (!next.includes(name)) insertSorted(next, name);
  return next.map(name => importedSheets.includes(name) ? hookName(name) : name);
}

function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.pos - a.pos || b.end - a.end);
  let result = text;
  for (const edit of sorted) result = result.slice(0, edit.pos) + edit.text + result.slice(edit.end);
  return result;
}

/** Exported sheets (e.g. blockStyles) become hooks; files importing them by name get the hook too. */
function exportedSheets() {
  const exported = new Set();
  for (const file of trackedFiles()) for (const sheet of findSheets(parse(file, fs.readFileSync(path.join(ROOT, file), 'utf8')))) if (sheet.exported) exported.add(sheet.name);
  return exported;
}

function run(files, dry) {
  const exported = exportedSheets();
  const report = [];
  let changed = 0;
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const importedSheets = [...exported].filter(name => new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\}`).test(text));
    const result = transformFile(file, importedSheets, report);
    if (result === null || result === text) continue;
    changed++;
    if (!dry) fs.writeFileSync(path.join(ROOT, file), result);
    console.log(`${dry ? 'would change' : 'changed'}: ${file}`);
  }
  console.log(`\n${changed} file(s) ${dry ? 'would change' : 'changed'}. Exported sheets turned into hooks: ${[...exported].join(', ') || 'none'}.`);
  if (report.length) console.log(`\nMANUAL (${report.length}):\n${report.map(line => `  ${line}`).join('\n')}`);
}

const args = process.argv.slice(2);
const files = args.filter(arg => !arg.startsWith('--')).map(file => file.split(path.sep).join('/'));
run(files.length ? files : trackedFiles(), args.includes('--dry'));
