import { describe, expect, test } from 'vitest';
import { lintMapping, resourceType, type FormNames } from '../src/index.ts';

const patient: FormNames = { Patient: resourceType(['Patient']) };

/** Each finding as 'rule: the text it marks', which also checks its path and range. */
function marks(body: unknown, names: FormNames | undefined = {}): string[] {
    return lintMapping(body, names).map(({ rule, path, at, range }) => {
        let node = body as any;
        for (const step of at === 'key' ? path.slice(0, -1) : path) node = node[step];
        const text = at === 'key' ? String(path.at(-1)) : node;
        if (at === 'key') expect(node).toHaveProperty([text]);
        return `${rule}: ${text.slice(range.startOffset, range.endOffset)}`;
    });
}

describe('rules', () => {
    test('a finding says where it is and what happens', () => {
        expect(lintMapping({ birthDate: 'on {{ %Patient.birthdate }}' }, patient)).toEqual([
            {
                rule: 'unknown-element',
                message: 'birthdate is not an element of Patient, so it returns nothing',
                path: ['birthDate'],
                at: 'value',
                range: { startOffset: 15, endOffset: 24 },
            },
        ]);
    });

    test('parse-error marks where the parser stopped and hides the other rules', () => {
        // Core marks where the parser stopped: here an empty range at the end.
        expect(marks({ id: '{{ %nope.where( }}' })).toEqual(['parse-error: ']);
    });

    test('undefined-variable accepts what the runtime and the form define', () => {
        const names = ['QuestionnaireResponse', 'resource', 'context', 'root', 'ucum', 'Patient'];
        expect(marks(names.map((name) => `{{ %${name} }}`), patient)).toEqual([]);
        expect(marks(['{{ %sct }}', '{{ %Patient }}'])).toEqual([
            'undefined-variable: %sct',
            'undefined-variable: %Patient',
        ]);
    });

    test('undefined-variable is silent when the form is not known', () => {
        expect(lintMapping({ id: '{{ %Patient.id }}' })).toEqual([]);
    });

    test('undefined-variable is silent after a computed defineVariable name', () => {
        expect(marks({ id: "{{ defineVariable('a' + 'b', 1).select(%ab) }}" })).toEqual([]);
    });

    test('unknown-element reads a bare path from the response', () => {
        expect(marks({ a: '{{ item.linkId }}', b: '{{ item.linkid }}' })).toEqual([
            'unknown-element: linkid',
        ]);
    });

    test('a launchContext type FHIR does not have is unknown', () => {
        expect(marks({ a: '{{ %P.idd }}' }, { P: resourceType(['Patint']) })).toEqual([]);
        expect(resourceType([])).toEqual({ kind: 'unknown' });
    });
});

describe('strings', () => {
    test('every interpolation is checked, and {{+ +}} too', () => {
        expect(marks({ a: '{{ %x }} and {{+ %y +}}' })).toEqual([
            'undefined-variable: %x',
            'undefined-variable: %y',
        ]);
    });

    test('an array expression wins over interpolation', () => {
        expect(marks({ a: '{[ %x ]} {{ %y }}' })).toEqual(['undefined-variable: %x']);
    });
});

describe('directives', () => {
    test('assign: entries see earlier ones, and keep their type', () => {
        const body = {
            '{% assign %}': [{ a: '{{ %b }}' }, { b: '{{ %Patient.name }}' }, { c: '{{ %b.famly }}' }],
            d: '{{ %c }}',
        };
        expect(marks(body, patient)).toEqual(['undefined-variable: %b', 'unknown-element: famly']);
    });

    test('assign: a sibling object does not see it', () => {
        expect(marks([{ '{% assign %}': { a: '1' }, b: '{{ %a }}' }, { b: '{{ %a }}' }])).toEqual([
            'undefined-variable: %a',
        ]);
    });

    test('context: changes the input and keeps %context', () => {
        const body = { '{{ item }}': { a: '{{ linkId }}', b: '{{ status }}', c: '{{ %context.status }}' } };
        expect(marks(body)).toEqual(['unknown-element: status']);
    });

    test('for: binds the item and the index for its body only', () => {
        const body = [
            { '{% for i, name in %Patient.name %}': '{{ %name.famly }} {{ %i }}' },
            '{{ %name }}',
        ];
        expect(marks(body, patient)).toEqual(['unknown-element: famly', 'undefined-variable: %name']);
    });

    test('for and if: the expression in the key is checked', () => {
        expect(marks({ '{% for x in %nope %}': '{{ %x }}' })).toEqual(['undefined-variable: %nope']);
        const body = { '{% if %yes %}': '{{ %a }}', '{% else %}': '{{ %b }}', c: '{{ %c }}' };
        expect(marks(body)).toEqual([
            'undefined-variable: %yes',
            'undefined-variable: %a',
            'undefined-variable: %b',
            'undefined-variable: %c',
        ]);
    });

    test('merge: its entries are checked, and an if beside it is only a key', () => {
        const body = { '{% merge %}': [{ '{% if %a %}': { b: '{{ %b }}' } }], '{% if %c %}': 'x' };
        expect(marks(body)).toEqual(['undefined-variable: %a', 'undefined-variable: %b']);
    });
});
