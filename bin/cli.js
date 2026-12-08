#!/usr/bin/env node

import {
  enrichDocumentV2_0,
  enrichDocumentV2_1,
  HTMLTemplate2_0,
  HTMLTemplate2_1,
  InvalidTemplateError,
  renderMarkdown,
} from '@secvisogram/html-template'
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

// Applies only to custom templates, which are the only way to get a runaway
// render; the library default is left untouched for the bundled templates.
const CUSTOM_TEMPLATE_RENDER_LIMIT_MS = 10_000

const args = parseArgs({
  allowPositionals: true,
  strict: false,
  options: {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  },
})

const [cmd] = args.positionals
// Pass through everything after the command token, unmodified. We can't
// just filter process.argv.slice(2) for values equal to `cmd` (as before) -
// that would also strip any option *value* that happens to equal the
// command name, e.g. `render -o render` would lose the "render" value for
// `-o`. Since `cmd` is always args.positionals[0], and parseArgs guarantees
// positionals appear in argv in the same relative order they were given,
// the command token is simply the first occurrence of `cmd` in argv.
const cmdIndex = process.argv.slice(2).indexOf(cmd)
const argv = process.argv.slice(2).filter((_, i) => i !== cmdIndex)

if (args.values.version) {
  console.log(await readOwnVersion())
} else if (args.values.help) {
  // Checked before dispatching to a subcommand, so `--help`/`-h` works the
  // same whether given as `secvisogram-render --help` or
  // `secvisogram-render render --help`.
  renderHelp()
} else if (cmd === 'render') {
  await render(argv)
} else if (!cmd) {
  console.error('error: missing command')
  renderHelp()
  process.exitCode = 1
} else {
  console.error(`unknown command: ${cmd}`)
  renderHelp()
  process.exitCode = 1
}

/**
 * Reads this package's own version from its package.json, since a plain
 * JSON import would need import attribute syntax that isn't available
 * consistently across the Node versions this CLI supports.
 */
async function readOwnVersion() {
  const packageJsonPath = fileURLToPath(
    new URL('../package.json', import.meta.url),
  )
  const raw = await readFile(packageJsonPath, 'utf8')
  return /** @type {{ version: string }} */ (JSON.parse(raw)).version
}

/**
 * @param {string[]} argv
 */
async function render(argv) {
  let args
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: {
          type: 'string',
          short: 'o',
        },
        template: {
          type: 'string',
          short: 't',
        },
        variables: {
          type: 'string',
          short: 'V',
        },
      },
    })
  } catch (/** @type {any} */ err) {
    console.error(`error: ${err.message}`)
    renderHelp()
    process.exitCode = 1
    return
  }
  const inputPath = args.positionals[0]
  const outputPath = args.values.output
  const templatePath = args.values.template
  const variablesPath = args.values.variables

  if (!inputPath) {
    console.error('error: missing required argument <input-file.json>')
    renderHelp()
    process.exitCode = 1
    return
  }

  const raw = await readTextFile(inputPath, 'input file')
  if (raw === undefined) {
    process.exitCode = 1
    return
  }

  let csafDoc
  try {
    csafDoc = JSON.parse(stripBom(raw))
  } catch (/** @type {any} */ err) {
    console.error(`error: invalid JSON in ${inputPath}: ${err.message}`)
    process.exitCode = 1
    return
  }

  // JSON.parse accepts any JSON value at the top level (e.g. `null`, `42`,
  // `"a string"`, `[1, 2, 3]`), not just objects, so this must be checked
  // explicitly - a CSAF document has to be an object to have a
  // `.document.csaf_version` field at all.
  if (!isJsonObject(csafDoc)) {
    console.error(
      `error: invalid CSAF document in ${inputPath}: expected a JSON object at the top level, got ${describeJsonType(csafDoc)}`,
    )
    process.exitCode = 1
    return
  }

  /** @type {string | undefined} */
  let template
  if (templatePath !== undefined) {
    template = await readTextFile(templatePath, 'template file')
    if (template === undefined) {
      process.exitCode = 1
      return
    }
  }

  /** @type {{} | undefined} */
  let variables
  if (variablesPath !== undefined) {
    variables = await readVariables(variablesPath)
    if (variables === undefined) {
      process.exitCode = 1
      return
    }
  }

  const templateOptions = {
    template,
    variables,
    renderLimit:
      template === undefined ? undefined : CUSTOM_TEMPLATE_RENDER_LIMIT_MS,
  }

  const version = csafDoc.document?.csaf_version
  let html

  try {
    if (version === '2.0') {
      const { document: enrichedDoc } = enrichDocumentV2_0(csafDoc)
      const parsedDoc = renderMarkdown(enrichedDoc)
      html = HTMLTemplate2_0({ document: parsedDoc, ...templateOptions })
    } else if (version === '2.1') {
      const { document: enrichedDoc } = enrichDocumentV2_1(csafDoc)
      const parsedDoc = renderMarkdown(enrichedDoc)
      html = HTMLTemplate2_1({ document: parsedDoc, ...templateOptions })
    } else {
      console.error(
        `error: unsupported or missing csaf_version: ${JSON.stringify(version)}. Expected "2.0" or "2.1".`,
      )
      process.exitCode = 1
      return
    }
  } catch (/** @type {any} */ err) {
    if (err instanceof InvalidTemplateError) {
      console.error(`error: invalid template ${templatePath}: ${err.message}`)
    } else {
      console.error(`error: failed to render document: ${err.message}`)
    }
    process.exitCode = 1
    return
  }

  try {
    if (outputPath) {
      await writeFile(outputPath, html, 'utf8')
    } else {
      process.stdout.write(html)
    }
  } catch (/** @type {any} */ err) {
    console.error(
      `error: could not write output file: ${outputPath}\n${err.message}`,
    )
    process.exitCode = 1
    return
  }
}

/**
 * Reads a UTF-8 text file. On failure, prints an `error:` message that names
 * the file and what it is (`kind`), and returns `undefined`.
 *
 * @param {string} path
 * @param {string} kind e.g. `input file`
 * @returns {Promise<string | undefined>}
 */
async function readTextFile(path, kind) {
  try {
    return await readFile(path, 'utf8')
  } catch (/** @type {any} */ err) {
    if (err.code === 'ENOENT') {
      console.error(`error: ${kind} not found: ${path}`)
    } else {
      console.error(`error: could not read ${kind}: ${path}\n${err.message}`)
    }
    return undefined
  }
}

/**
 * Reads the JSON object in a `--variables` file. On failure, prints an
 * `error:` message naming the file and returns `undefined`.
 *
 * @param {string} path
 * @returns {Promise<{} | undefined>}
 */
async function readVariables(path) {
  const raw = await readTextFile(path, 'variables file')
  if (raw === undefined) return undefined

  let variables
  try {
    variables = JSON.parse(stripBom(raw))
  } catch (/** @type {any} */ err) {
    console.error(
      `error: invalid JSON in variables file ${path}: ${err.message}`,
    )
    return undefined
  }

  if (!isJsonObject(variables)) {
    console.error(
      `error: invalid variables file ${path}: expected a JSON object at the top level, got ${describeJsonType(variables)}`,
    )
    return undefined
  }
  return variables
}

/**
 * Strips a leading UTF-8 byte-order-mark (BOM), if present, so JSON.parse
 * doesn't choke on it.
 *
 * @param {string} text
 */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * @param {unknown} value a value returned by JSON.parse
 * @returns {value is Record<string, any>}
 */
function isJsonObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * @param {unknown} value a value returned by JSON.parse
 */
function describeJsonType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  return typeof value
}

function renderHelp() {
  const bin = basename(process.argv[1])
  console.log(`
usage: ${bin} <command> [options]

commands:
    render [-o <output-file.html>] [-t <template-file>] [-V <variables-file.json>] <input-file.json>
        Render a CSAF 2.0 or 2.1 JSON document to HTML.

        <input-file.json>
            Path to the CSAF JSON file

        --output, -o <output-file.html>
            Path to write the HTML output (default: stdout)

        --template, -t <template-file>
            Path to a custom Liquid template that replaces the bundled
            template (default: the bundled template for the document's CSAF
            version). Any file name works. The same template is used for
            CSAF 2.0 and 2.1 documents, so it is up to you to make it fit
            the document's CSAF version. Rendering is stopped after ${CUSTOM_TEMPLATE_RENDER_LIMIT_MS / 1000}
            seconds. Custom templates are trusted input and not sandboxed:
            only use templates you trust.

        --variables, -V <variables-file.json>
            Path to a JSON file containing an object. A custom template can
            output its values as {{ variables.<name> }}, for example a logo
            passed as a data URI. Values are HTML-escaped unless the
            template uses "| raw". The bundled templates ignore variables.

options:
    --help, -h
        Show this help message

    --version, -v
        Show the installed version of ${bin}
`)
}
