# @secvisogram/cli

A command-line interface for rendering [CSAF](https://oasis-open.github.io/csaf-documentation/)
(Common Security Advisory Framework) documents (versions 2.0 and 2.1) to
HTML, without needing the [Secvisogram](https://github.com/secvisogram/secvisogram)
web app - see [issue #606](https://github.com/secvisogram/secvisogram/issues/606).

It uses [`@secvisogram/html-template`](https://github.com/secvisogram/html-template)
for the actual rendering, and is a thin wrapper around it.

## Installation

```sh
npm install -g @secvisogram/cli
```

## Usage

```sh
secvisogram-render render <input-file.json> [-o <output-file.html>]
    [-t <template-file>] [-V <variables-file.json>]
secvisogram-render --help
secvisogram-render --version
```

- `<input-file.json>` - path to a CSAF 2.0 or 2.1 JSON document.
- `--output, -o <output-file.html>` - path to write the rendered HTML to.
  If omitted, the HTML is written to stdout instead.
- `--template, -t <template-file>` - render with your own
  [custom template](#custom-templates) instead of the bundled one.
- `--variables, -V <variables-file.json>` - path to a JSON file with an object
  whose values a custom template can output as `{{ variables.<name> }}`, for
  example a logo. Can be combined with `--template`.
- `--help, -h` - print usage information. Works both on its own
  (`secvisogram-render --help`) and after a command
  (`secvisogram-render render --help`).
- `--version, -v` - print the installed version of `@secvisogram/cli`.

### Examples

Render to stdout:

```sh
secvisogram-render render advisory.json
```

Render to a file:

```sh
secvisogram-render render advisory.json -o advisory.html
```

The CSAF version (`2.0` or `2.1`) is read from the document's
`document.csaf_version` field; there's no separate flag to select it.
Any other value (or a missing field) is rejected with an error.

The output is a single, self-contained HTML file/string - all CSS is
inlined into `<style>` tags, so it works fully offline and can be opened
directly from disk (`file://...`) without any other files alongside it.

## Custom templates

By default the HTML is rendered with the template bundled in
[`@secvisogram/html-template`](https://github.com/secvisogram/html-template)
for the document's CSAF version. With `--template` (`-t`) you can replace it
with your own [Liquid](https://liquidjs.com/) template:

```sh
secvisogram-render render advisory.json --template my-template.liquid -o advisory.html
```

- The recommended starting point is the example in
  [`examples/custom-template.liquid`](https://github.com/secvisogram/cli/blob/main/examples/custom-template.liquid). Its
  comments explain the template contract and the unstable resources. Run it
  from a checkout of this repository, with the logo and footer from the small
  variables file next to it:

  ```sh
  secvisogram-render render advisory.json \
    --template examples/custom-template.liquid \
    --variables examples/variables.json \
    -o advisory.html
  ```

- The template fully replaces the bundled one. Any file name works (`.liquid`
  is just a convention), and the same flag applies to CSAF 2.0 and 2.1
  documents.
- A template can rely on the enriched document fields, the custom filters
  (`secure_href`, `upper_first`, `remove_trailing_comma`), Liquid's built-in
  filters and the [variables](#variables). These are the stable template contract, described in the
  [`@secvisogram/html-template` README](https://github.com/secvisogram/html-template#custom-templates).
- Unstable template resources have names that start with an underscore, such
  as the stylesheet partials `_gutenberg_css`, `_modern_css` and
  `_preview_css`. You can use them with `{% render '_gutenberg_css' %}`, but
  they may change in any release.
- Output is HTML-escaped by default; use `| raw` only for values that already
  are HTML, such as the markdown fields.
- **Matching the CSAF version is your responsibility.** Nothing checks that
  the template fits the version of the document: a field that does not exist
  in that version renders as empty.
- **Custom templates are trusted input.** Liquid has loops and conditions and
  there is no sandbox. The CLI stops a render after 10 seconds when
  `--template` is used, but only use templates you trust.

### Variables

`--variables` (`-V`) reads a JSON object from a file and passes it to a custom
template, where it is available only as `variables`:

```json
{ "logo": "data:image/png;base64,...", "footer": "Acme Security Team" }
```

```liquid
<img src="{{ variables.logo }}" alt="">
<footer>{{ variables.footer }}</footer>
```

Variables never mix with the document's fields, so a variable named
`document` does not change the document. They are escaped like all other
output (use `| raw` for HTML you prepared yourself) and are trusted data.
The bundled templates ignore them.

## Exit codes

The CLI exits with `1` and prints a message prefixed with `error:` to
stderr (instead of a raw stack trace) for:

- a missing or unreadable input file
- invalid JSON in the input file (a leading UTF-8 byte-order-mark, if
  present, is stripped automatically before parsing)
- an unsupported or missing `document.csaf_version`
- a missing or unreadable template file (`--template`)
- a template that cannot be parsed (`error: invalid template ...`, with the
  line and column where available)
- a custom template that fails while rendering, or that takes longer than the
  10-second render time limit (`error: failed to render document ...`)
- a missing or unreadable variables file, invalid JSON in it, or JSON that is
  not an object (`--variables`)
- a failure while writing the output file
- an unknown or missing command

On success, it exits with `0`.

## Development

```sh
git clone https://github.com/secvisogram/cli
cd cli
npm install
npm test   # type-check, prettier --check, and run the test suite
```
