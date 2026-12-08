import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)

const cliPath = fileURLToPath(new URL('../bin/cli.js', import.meta.url))
const fixture = (/** @type {string} */ name) =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

/**
 * Runs the CLI as a real child process (bin/cli.js executes top-level code
 * and calls `process.exit`, so it can't be exercised via a plain import) and
 * returns its stdout/stderr/exit code instead of throwing on a non-zero
 * exit code.
 *
 * @param {string[]} args
 * @param {{ cwd?: string }} [options]
 */
async function runCli(args, options) {
  try {
    const { stdout, stderr } = await execFileAsync('node', [cliPath, ...args], {
      cwd: options?.cwd,
    })
    return { stdout, stderr, exitCode: 0 }
  } catch (/** @type {any} */ err) {
    return {
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
      exitCode: err.code,
    }
  }
}

describe('render', () => {
  it('renders a valid CSAF 2.0 document to stdout as HTML', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('<!DOCTYPE html>')
    expect(stdout).toContain('Test Advisory 2.0')
    expect(stdout).toContain('ACME-2024-001')
  })

  it('renders a valid CSAF 2.1 document to stdout as HTML', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.1.json'),
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('<!DOCTYPE html>')
    expect(stdout).toContain('Test Advisory 2.1')
    expect(stdout).toContain('ACME-2024-002')
  })

  it('strips a UTF-8 byte-order-mark before parsing the input as JSON', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0-bom.json'),
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('Test Advisory 2.0')
  })

  it('renders markdown fields in a CSAF 2.1 document as HTML, not raw markdown syntax', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.1-with-markdown.json'),
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('<strong>Important</strong>')
    expect(stdout).not.toContain('**Important**')
  })

  describe('with --output/-o', () => {
    /** @type {string} */
    let outDir

    beforeEach(async () => {
      outDir = await mkdtemp(join(tmpdir(), 'secvisogram-cli-test-'))
    })

    afterEach(async () => {
      await rm(outDir, { recursive: true, force: true })
    })

    it('writes the rendered HTML to the given file instead of stdout', async () => {
      const outPath = join(outDir, 'out.html')
      const { stdout, stderr, exitCode } = await runCli([
        'render',
        fixture('valid-2.0.json'),
        '-o',
        outPath,
      ])
      expect(exitCode).toBe(0)
      expect(stderr).toBe('')
      expect(stdout).toBe('')

      const html = await readFile(outPath, 'utf8')
      expect(html).toContain('Test Advisory 2.0')
    })

    it('supports the long-form --output flag', async () => {
      const outPath = join(outDir, 'out.html')
      const { exitCode } = await runCli([
        'render',
        fixture('valid-2.0.json'),
        '--output',
        outPath,
      ])
      expect(exitCode).toBe(0)
      const html = await readFile(outPath, 'utf8')
      expect(html).toContain('Test Advisory 2.0')
    })
  })

  it('exits with a clean error message when the input file does not exist', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('does-not-exist.json'),
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('error: input file not found')
  })

  it('exits with a clean error message when the input is not valid JSON', async () => {
    const { stderr, exitCode } = await runCli([
      'render',
      fixture('invalid.json'),
    ])
    expect(exitCode).toBe(1)
    expect(stderr).toContain('error: invalid JSON')
  })

  it('exits with a clean error message for an unsupported csaf_version', async () => {
    const { stderr, exitCode } = await runCli([
      'render',
      fixture('unsupported-version.json'),
    ])
    expect(exitCode).toBe(1)
    expect(stderr).toContain(
      'error: unsupported or missing csaf_version: "1.0"',
    )
  })

  it('exits with a clean error message when the input is valid JSON but not an object (e.g. null)', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('null-input.json'),
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('error: invalid CSAF document')
    expect(stderr).toContain('got null')
  })

  it('handles an output path that happens to be identical to the "render" command name', async () => {
    // Regression test: the top-level dispatcher used to strip *every*
    // argv entry equal to the command token ("render"), not just the
    // command token itself, so `-o render` would lose its value. Uses a
    // bare relative filename (run with cwd set to a scratch dir) to
    // reproduce the exact string collision, rather than a path that merely
    // ends with "render".
    const outDir = await mkdtemp(join(tmpdir(), 'secvisogram-cli-test-'))
    try {
      const { stderr, exitCode } = await runCli(
        ['render', fixture('valid-2.0.json'), '-o', 'render'],
        { cwd: outDir },
      )
      expect(exitCode).toBe(0)
      expect(stderr).toBe('')
      const html = await readFile(join(outDir, 'render'), 'utf8')
      expect(html).toContain('Test Advisory 2.0')
    } finally {
      await rm(outDir, { recursive: true, force: true })
    }
  })

  it('exits with a clean error message for an unrecognised flag, instead of a raw stack trace', async () => {
    const { stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '--outptu',
      'out.html',
    ])
    expect(exitCode).toBe(1)
    expect(stderr).toContain('error:')
    // A raw Node stack trace would include a "TypeError [ERR_..." style
    // header and "file://" stack frames - neither should appear.
    expect(stderr).not.toContain('file://')
    expect(stderr).not.toMatch(/^\w*Error/m)
  })

  it('prints usage and exits with an error when no input file is given', async () => {
    const { stderr, exitCode } = await runCli(['render'])
    expect(exitCode).toBe(1)
    expect(stderr).toContain(
      'error: missing required argument <input-file.json>',
    )
  })
})

const template = (/** @type {string} */ name) =>
  fileURLToPath(new URL(`./fixtures/templates/${name}`, import.meta.url))

/**
 * A raw Node stack trace would include "file://" stack frames or an
 * "XxxError" header line - neither should appear in a clean error.
 *
 * @param {string} stderr
 */
function expectNoStackTrace(stderr) {
  expect(stderr).not.toContain('file://')
  expect(stderr).not.toMatch(/^\w*Error/m)
  expect(stderr).not.toMatch(/^\s+at /m)
}

describe('render --template/-t', () => {
  it.each([
    ['2.0', 'valid-2.0.json', 'Test Advisory 2.0', 'ACME-2024-001'],
    ['2.1', 'valid-2.1.json', 'Test Advisory 2.1', 'ACME-2024-002'],
  ])(
    'renders a CSAF %s document with the custom template instead of the bundled one',
    async (_version, inputFile, title, id) => {
      const { stdout, stderr, exitCode } = await runCli([
        'render',
        fixture(inputFile),
        '--template',
        template('title.liquid'),
      ])
      expect(exitCode).toBe(0)
      expect(stderr).toBe('')
      expect(stdout).toBe(`<h1>${title}</h1>\n<p>${id}</p>\n`)
    },
  )

  it('supports the short flag -t and any template file name', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      template('title.tpl'),
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toBe('<h1>Test Advisory 2.0</h1>\n')
  })

  it('writes the custom rendering to the --output file', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'secvisogram-cli-test-'))
    try {
      const outPath = join(outDir, 'out.html')
      const { stdout, exitCode } = await runCli([
        'render',
        fixture('valid-2.0.json'),
        '-t',
        template('title.tpl'),
        '-o',
        outPath,
      ])
      expect(exitCode).toBe(0)
      expect(stdout).toBe('')
      expect(await readFile(outPath, 'utf8')).toBe(
        '<h1>Test Advisory 2.0</h1>\n',
      )
    } finally {
      await rm(outDir, { recursive: true, force: true })
    }
  })

  it.each(['valid-2.0.json', 'valid-2.1.json'])(
    'lets a custom template use the CSS partials (%s)',
    async (inputFile) => {
      const { stdout, stderr, exitCode } = await runCli([
        'render',
        fixture(inputFile),
        '-t',
        template('css-partials.liquid'),
      ])
      expect(exitCode).toBe(0)
      expect(stderr).toBe('')
      const bundled = await runCli(['render', fixture(inputFile)])
      const styles = [
        ...bundled.stdout.matchAll(/<style>([\s\S]*?)<\/style>/g),
      ].map((match) => match[1])
      expect(styles).toHaveLength(3)
      for (const css of styles) {
        expect(stdout).toContain(css)
      }
    },
  )

  it('leaves the output unchanged when no template is given', async () => {
    const withoutFlag = await runCli(['render', fixture('valid-2.0.json')])
    expect(withoutFlag.stdout).toContain('<!DOCTYPE html>')
    expect(withoutFlag.stdout).not.toContain('<h1>Test Advisory 2.0</h1>\n')
  })

  it('exits with a clean error naming the file when the template file does not exist', async () => {
    const missing = template('does-not-exist.liquid')
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      missing,
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain(`error: template file not found: ${missing}`)
    expect(stderr).not.toContain('input file')
    expectNoStackTrace(stderr)
  })

  it('exits with a clean error naming the file when the template file is unreadable', async () => {
    // A directory exists but cannot be read as a file (EISDIR).
    const directory = fileURLToPath(new URL('./fixtures', import.meta.url))
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      directory,
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain(
      `error: could not read template file: ${directory}`,
    )
    expectNoStackTrace(stderr)
  })

  it('reports a missing input file as an input file error even with a template', async () => {
    const { stderr, exitCode } = await runCli([
      'render',
      fixture('does-not-exist.json'),
      '-t',
      template('title.liquid'),
    ])
    expect(exitCode).toBe(1)
    expect(stderr).toContain('error: input file not found')
  })

  it('exits with "error: invalid template" and the line for a Liquid syntax error', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      template('syntax-error.liquid'),
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('error: invalid template')
    expect(stderr).toContain('line:2')
    expect(stderr).not.toContain('failed to render document')
    expectNoStackTrace(stderr)
  })

  it('exits with "error: failed to render document" for a runtime error in the template', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      template('runtime-error.liquid'),
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('error: failed to render document')
    expect(stderr).not.toContain('invalid template')
    expectNoStackTrace(stderr)
  })

  it('stops a runaway template after the 10 second time limit', async () => {
    const started = Date.now()
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      template('endless-loop.liquid'),
    ])
    expect(Date.now() - started).toBeLessThan(25_000)
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('error: failed to render document')
    expectNoStackTrace(stderr)
  }, 30_000)
})

describe('render --variables/-V', () => {
  it('passes the variables to the custom template, escaped unless | raw is used', async () => {
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '--template',
      template('variables.liquid'),
      '--variables',
      fixture('variables.json'),
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toBe(
      [
        '<img src="data:image/png;base64,iVBORw0KGgo=">',
        '<p>&lt;b&gt;escaped&lt;/b&gt;</p>',
        '<p><i>raw</i></p>',
        '<p>Test Advisory 2.0</p>',
        '',
      ].join('\n'),
    )
  })

  it('supports the short flag -V', async () => {
    const { stdout, exitCode } = await runCli([
      'render',
      fixture('valid-2.1.json'),
      '-t',
      template('variables.liquid'),
      '-V',
      fixture('variables.json'),
    ])
    expect(exitCode).toBe(0)
    expect(stdout).toContain('<p><i>raw</i></p>')
    expect(stdout).toContain('<p>Test Advisory 2.1</p>')
  })

  it('leaves the bundled template unaffected when variables are given without a template', async () => {
    const withVariables = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-V',
      fixture('variables.json'),
    ])
    const without = await runCli(['render', fixture('valid-2.0.json')])
    expect(withVariables.exitCode).toBe(0)
    expect(withVariables.stdout).toBe(without.stdout)
  })

  it('exits with a clean error naming the file when the variables file does not exist', async () => {
    const missing = fixture('does-not-exist.json')
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-t',
      template('variables.liquid'),
      '-V',
      missing,
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain(`error: variables file not found: ${missing}`)
    expectNoStackTrace(stderr)
  })

  it('exits with a clean error naming the file when the variables file is unreadable', async () => {
    const directory = fileURLToPath(new URL('./fixtures', import.meta.url))
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-V',
      directory,
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain(
      `error: could not read variables file: ${directory}`,
    )
    expectNoStackTrace(stderr)
  })

  it('exits with a clean error when the variables file is not valid JSON', async () => {
    const path = fixture('variables-invalid.json')
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-V',
      path,
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain(`error: invalid JSON in variables file ${path}`)
    expectNoStackTrace(stderr)
  })

  it('exits with a clean error when the variables file is JSON but not an object', async () => {
    const path = fixture('variables-array.json')
    const { stdout, stderr, exitCode } = await runCli([
      'render',
      fixture('valid-2.0.json'),
      '-V',
      path,
    ])
    expect(exitCode).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain(`error: invalid variables file ${path}`)
    expect(stderr).toContain('expected a JSON object')
    expect(stderr).toContain('got an array')
    expectNoStackTrace(stderr)
  })
})

describe('examples/', () => {
  const exampleTemplate = fileURLToPath(
    new URL('../examples/custom-template.liquid', import.meta.url),
  )
  const exampleVariables = fileURLToPath(
    new URL('../examples/variables.json', import.meta.url),
  )

  it.each([
    ['2.0', 'detailed-2.0.json'],
    ['2.1', 'detailed-2.1.json'],
    ['2.0', 'valid-2.0.json'],
    ['2.1', 'valid-2.1.json'],
  ])(
    'the example template renders a CSAF %s document (%s)',
    async (_version, inputFile) => {
      const { stdout, stderr, exitCode } = await runCli([
        'render',
        fixture(inputFile),
        '-t',
        exampleTemplate,
        '-V',
        exampleVariables,
      ])
      expect(exitCode).toBe(0)
      expect(stderr).toBe('')
      expect(stdout).toContain('<!DOCTYPE html>')
      expect(stdout).toContain('<style>')
      expect(stdout).toContain('<img src="data:image/png;base64,')
      expect(stdout).toContain('Acme Security Team')
    },
  )

  it.each(['detailed-2.0.json', 'detailed-2.1.json'])(
    'the example template shows the document content, raw markdown HTML and only safe links (%s)',
    async (inputFile) => {
      const { stdout } = await runCli([
        'render',
        fixture(inputFile),
        '-t',
        exampleTemplate,
      ])
      expect(stdout).toContain('<strong>Heads up</strong>')
      expect(stdout).toContain('CVE-2024-0001')
      expect(stdout).toContain('<a href="https://example.com/advisory">')
      expect(stdout).not.toContain('javascript:')
      expect(stdout).not.toContain('<img')
    },
  )
})

describe('unknown commands', () => {
  it('prints an error and usage when no command is given', async () => {
    const { stderr, exitCode } = await runCli([])
    expect(exitCode).toBe(1)
    expect(stderr).toContain('error: missing command')
  })

  it('prints an error and usage for an unrecognised command', async () => {
    const { stderr, exitCode } = await runCli(['not-a-real-command'])
    expect(exitCode).toBe(1)
    expect(stderr).toContain('unknown command: not-a-real-command')
  })
})

describe('--help/-h', () => {
  it('prints usage and exits 0 when given with no command', async () => {
    const { stdout, stderr, exitCode } = await runCli(['--help'])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('usage:')
    expect(stdout).toContain('render')
  })

  it('documents --template and --variables', async () => {
    const { stdout } = await runCli(['render', '--help'])
    expect(stdout).toContain('--template, -t')
    expect(stdout).toContain('--variables, -V')
    expect(stdout).toContain('trusted input')
  })

  it('supports the short flag -h', async () => {
    const { stdout, exitCode } = await runCli(['-h'])
    expect(exitCode).toBe(0)
    expect(stdout).toContain('usage:')
  })

  it('prints usage and exits 0 when given after the render command', async () => {
    const { stdout, stderr, exitCode } = await runCli(['render', '--help'])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('usage:')
  })
})

describe('--version/-v', () => {
  it('prints the installed package version and exits 0', async () => {
    const packageJson = JSON.parse(
      await readFile(
        fileURLToPath(new URL('../package.json', import.meta.url)),
        'utf8',
      ),
    )
    const { stdout, stderr, exitCode } = await runCli(['--version'])
    expect(exitCode).toBe(0)
    expect(stderr).toBe('')
    expect(stdout.trim()).toBe(packageJson.version)
  })

  it('supports the short flag -v', async () => {
    const { stdout, exitCode } = await runCli(['-v'])
    expect(exitCode).toBe(0)
    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
  })
})
