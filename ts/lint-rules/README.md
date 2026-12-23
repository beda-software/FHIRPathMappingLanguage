# FPML lint rules

Finds mistakes in the FHIRPath of an FPML mapping, without running the mapping. It models the TypeScript server (`ts/server`), not strict, with the R4 model, as fhir-sdc calls it.

```ts
lintMapping(mapping.body, { Patient: resourceType(['Patient']) });
// [{ rule: 'unknown-element', message: 'birthdate is not an element of Patient, …',
//    path: ['birthDate'], at: 'value', range: { startOffset: 12, endOffset: 21 } }]
```

It knows nothing of files, YAML, Questionnaires, settings or output. The linters built on it do that.

| Rule | Reports |
| :- | :- |
| `parse-error` | An expression that is not valid FHIRPath |
| `undefined-variable` | A `%name` that nothing in the mapping, the runtime or the form defines at that point |
| `unknown-element` | An element that the type it is read from does not have |

## Setup

It uses the FHIRPath functions of `@aehrc/sdc-questionnaire-lint`, which no release has yet. Until one does, build the package from a checkout that has its `./fhirpath` entry, and put it in `.core/core.tgz` before `npm install`:

```sh
npm pack --workspace @aehrc/sdc-questionnaire-lint --pack-destination <here>/.core
mv .core/aehrc-sdc-questionnaire-lint-*.tgz .core/core.tgz
```
