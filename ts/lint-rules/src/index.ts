import { checkFhirPath, type InferredType } from '@aehrc/sdc-questionnaire-lint/fhirpath';

export type { InferredType };

export type RuleId = 'parse-error' | 'undefined-variable' | 'unknown-element';

export interface MappingFinding {
    rule: RuleId;
    message: string;
    /** Keys and array indexes from the mapping's body to the string, or to the key when at is 'key'. */
    path: (string | number)[];
    at: 'value' | 'key';
    /** Zero-based UTF-16 offsets within that string or key; the end is exclusive. */
    range: { startOffset: number; endOffset: number };
}

/** The names a form supplies, without %, such as its launchContext. */
export type FormNames = Record<string, InferredType>;

interface Scope {
    /** What a path without a %name reads. */
    input: InferredType;
    names: FormNames;
}

/** Where a string or a key is. */
type Place = Pick<MappingFinding, 'path' | 'at'>;

const release = 'R4';
const unknown: InferredType = { kind: 'unknown' };
const known = (type: string): InferredType => ({ kind: 'known', possibleTypes: [type] });
const response = known('QuestionnaireResponse');
const questionnaire = known('Questionnaire');

// What fhir-sdc passes to the server, and what the server and fhirpath.js add.
const runtimeNames: FormNames = {
    QuestionnaireResponse: response,
    questionnaire_response: response,
    resource: response,
    context: response,
    root: response,
    Questionnaire: questionnaire,
    questionnaire,
    ucum: unknown,
};

// What a mistake does when the mapping runs, after core's fact.
const consequences: Record<RuleId, string> = {
    'parse-error': '',
    'undefined-variable': ', so the mapping fails when it is evaluated',
    'unknown-element': ', so it returns nothing',
};

// The server's own patterns (ts/server/src/core/extract.ts).
const patterns = {
    array: /{\[\s*([\s\S]+?)\s*\]}/d,
    interpolation: /{{\+?\s*([\s\S]+?)\s*\+?}}/dg,
    assign: /{%\s*assign\s*%}/,
    merge: /{%\s*merge\s*%}/,
    context: /{{\s*(.+?)\s*}}/d,
    for: /{%\s*for\s+(?:(\w+?)\s*,\s*)?(\w+?)\s+in\s+(.+?)\s*%}/d,
    if: /{%\s*if\s+(.+?)\s*%}/d,
};

/** The type of a launchContext name, from the codes the form gives it. Core reads a code that is not a type as unknown. */
export function resourceType(codes: readonly string[]): InferredType {
    return codes.length > 0 ? { kind: 'known', possibleTypes: codes } : unknown;
}

/**
 * Checks the FHIRPath in a mapping's body. Without formNames, the names a form supplies are not
 * known, so no undefined variable is reported.
 */
export function lintMapping(body: unknown, formNames?: FormNames): MappingFinding[] {
    const findings: MappingFinding[] = [];

    /** Reports the mistakes in an expression that starts at offset, and returns its type. */
    function check(expression: string, offset: number, place: Place, scope: Scope): InferredType {
        const report = (rule: RuleId, message: string, start: number, end: number) =>
            findings.push({
                rule,
                message,
                ...place,
                range: { startOffset: offset + start, endOffset: offset + end },
            });

        const result = checkFhirPath(expression, {
            release,
            inputType: scope.input,
            availableVariables: scope.names,
        });
        for (const problem of result.problems) {
            const { kind, message, startOffset, endOffset } = problem;
            if (kind === 'unknown-function') continue;
            // Without the form, the names it supplies are not known.
            if (kind === 'undefined-variable' && formNames === undefined) continue;
            // Core's message ends with one full stop, and states no consequence.
            report(kind, message.slice(0, -1) + consequences[kind], startOffset, endOffset);
        }
        return result.resultType;
    }

    /** Checks the group of a match, in the string or key it was matched in. */
    function checkGroup(match: RegExpExecArray, group: number, place: Place, scope: Scope) {
        return check(match[group] ?? '', match.indices?.[group]?.[0] ?? 0, place, scope);
    }

    /** Returns the type of the string's value, when the whole string is one expression. */
    function visitString(text: string, place: Place, scope: Scope): InferredType {
        const array = patterns.array.exec(text);
        if (array !== null) return checkGroup(array, 1, place, scope);
        let type = unknown;
        for (const match of text.matchAll(patterns.interpolation)) {
            const result = checkGroup(match, 1, place, scope);
            if (match[0] === text) type = result;
        }
        return type;
    }

    /** Each entry sees the ones before it. */
    function visitAssign(block: unknown, path: Place['path'], scope: Scope): Scope {
        const assigned = { ...scope, names: { ...scope.names } };
        const entries: [unknown, Place['path']][] = Array.isArray(block)
            ? block.map((entry, index) => [entry, [...path, index]])
            : [[block, path]];
        for (const [entry, entryPath] of entries) {
            if (!isObject(entry)) continue;
            for (const [name, value] of Object.entries(entry)) {
                assigned.names[name] = visit(value, [...entryPath, name], assigned);
            }
        }
        return assigned;
    }

    /** In the server's order: assign, then only the first of context, merge, for and if. */
    function visitObject(node: Record<string, unknown>, path: Place['path'], outer: Scope): void {
        let keys = Object.keys(node);
        const at = (key: string): Place => ({ path: [...path, key], at: 'key' });
        const find = (pattern: RegExp) => keys.find((key) => pattern.test(key));

        const assign = find(patterns.assign);
        const scope =
            assign === undefined ? outer : visitAssign(node[assign], [...path, assign], outer);
        keys = keys.filter((key) => key !== assign);

        const context = find(patterns.context);
        if (context !== undefined) {
            const match = patterns.context.exec(context)!;
            const input = checkGroup(match, 1, at(context), scope);
            visit(node[context], [...path, context], { ...scope, input });
            return;
        }
        if (find(patterns.merge) === undefined) {
            const loop = find(patterns.for);
            if (loop !== undefined) {
                const match = patterns.for.exec(loop)!;
                const [, index, item = ''] = match;
                const names = { ...scope.names, [item]: checkGroup(match, 3, at(loop), scope) };
                if (index !== undefined) names[index] = known('System.Integer');
                visit(node[loop], [...path, loop], { ...scope, names });
                return;
            }
            const condition = find(patterns.if);
            if (condition !== undefined) {
                checkGroup(patterns.if.exec(condition)!, 1, at(condition), scope);
            }
        }
        for (const key of keys) visit(node[key], [...path, key], scope);
    }

    function visit(node: unknown, path: Place['path'], scope: Scope): InferredType {
        if (typeof node === 'string') return visitString(node, { path, at: 'value' }, scope);
        if (Array.isArray(node)) node.forEach((item, index) => visit(item, [...path, index], scope));
        else if (isObject(node)) visitObject(node, path, scope);
        return unknown;
    }

    visit(body, [], { input: response, names: { ...formNames, ...runtimeNames } });
    return findings;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
