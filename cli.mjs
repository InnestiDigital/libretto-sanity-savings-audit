#!/usr/bin/env node
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { ExportIssue, inspectExport } from './inventory.mjs'
import { estimate } from './cost.mjs'
import { auditReport, printReport } from './report.mjs'

const help = [
  'Libretto · Offline dataset audit',
  '',
  'libretto-sanity-savings-audit <data.ndjson | -> [options]',
  '',
  '  -                      Read plain NDJSON from standard input',
  '  --json                 Emit one JSON report with aggregate counts',
  '  --interactive          Ask about costs on a terminal after reading the file',
  '  -h, --help             Show these options',
  '',
  'Optional annual comparison · choose one source',
  '  --monthly-usd AMOUNT   Current total monthly bill including hosting, even 0',
  '  --seats N              Growth model, 1–50 paid seats',
  '    --datasets N         Total datasets, 1–4 (default 2)',
  '    --credits N          Monthly AI credits (default 0)',
  '    --bandwidth-gb N     Whole monthly GB (default 0)',
  '    --hosting-usd AMOUNT Monthly frontend hosting (default 0)',
  '',
  'Workspace and currency',
  '  --domains N            Required custom domains, 0–55',
  '  --usd-per-eur RATE     Required USD for €1, up to 6 decimals',
  '  --billing TERM         monthly (default) or annual',
  '  --ai-eur AMOUNT        Monthly AI service cost in EUR (default 0)',
  '',
  'Use plain decimal amounts. Counts and costs stay on this machine.',
].join('\n')

const valueFlags = new Set([
  'monthly-usd', 'seats', 'datasets', 'credits', 'bandwidth-gb', 'hosting-usd',
  'domains', 'usd-per-eur', 'billing', 'ai-eur',
])
class UsageError extends Error {}
class Cancelled extends Error {}

function parse(args) {
  const flags = new Set()
  const options = {}
  let file
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--json' || arg === '--interactive') {
      if (flags.has(arg)) throw new UsageError('Duplicate option.')
      flags.add(arg)
    } else if (arg === '--' && i === args.length - 2 && !file) {
      file = args[++i]
    } else if (arg.startsWith('-') && arg !== '-') {
      const key = arg.slice(2)
      if (!arg.startsWith('--') || !valueFlags.has(key)) throw new UsageError('Unknown option. See --help.')
      if (Object.hasOwn(options, key)) throw new UsageError('Duplicate option.')
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new UsageError('Missing value for --' + key + '.')
      options[key] = args[++i]
    } else {
      if (file !== undefined) throw new UsageError('Use one dataset at a time.')
      file = arg
    }
  }
  if (!file) throw new UsageError('Specify an extracted NDJSON file or - for stdin. See --help.')
  const interactive = flags.has('--interactive')
  if (interactive && (file === '-' || flags.size > 1 || Object.keys(options).length || !process.stdin.isTTY || !process.stderr.isTTY)) {
    throw new UsageError('Use --interactive with one file in a terminal, without any other options.')
  }
  return { file, options, interactive, json: flags.has('--json') }
}

async function ask() {
  const terminal = createInterface({ input: process.stdin, output: process.stderr, terminal: true })
  const cancel = new AbortController()
  terminal.on('SIGINT', () => cancel.abort())
  terminal.on('close', () => cancel.abort())
  const options = {}
  async function prompt(field, label, fallback) {
    const hint = fallback === undefined ? '' : ' [' + fallback + ']'
    while (true) {
      const typed = (await terminal.question(label + hint + ' › ', { signal: cancel.signal })).trim().toLowerCase()
      const answer = typed || fallback || ''
      if (field === 'mode') {
        if (answer === 'bill' || answer === 'growth') return answer
        process.stderr.write('Choose bill or growth.\n')
        continue
      }
      try {
        // Check the field against the same rules as noninteractive mode.
        // Fill only the missing future answers. No placeholder enters the report.
        const candidate = { domains: '0', 'usd-per-eur': '1', ...options, [field]: answer }
        estimate(candidate)
        options[field] = answer
        return
      } catch (error) {
        process.stderr.write(error.message.replace(' for --' + field, '').replace('--' + field + ' ', '') + '\n')
      }
    }
  }
  try {
    const mode = await prompt('mode', 'Current monthly bill or Growth model? bill/growth', 'bill')
    if (mode === 'growth') {
      await prompt('seats', 'Paid seats')
      await prompt('datasets', 'Datasets in the project', '2')
      await prompt('credits', 'Monthly AI credits', '0')
      await prompt('bandwidth-gb', 'Monthly bandwidth in whole GB', '0')
      await prompt('hosting-usd', 'Monthly frontend hosting in USD', '0')
    } else {
      await prompt('monthly-usd', 'All-in current bill per month in USD')
    }
    await prompt('domains', 'Custom domains in one workspace')
    await prompt('billing', 'Billing term, monthly or annual', 'monthly')
    await prompt('ai-eur', 'Monthly AI service in EUR', '0')
    await prompt('usd-per-eur', 'USD for one EUR')
    return options
  } catch (error) {
    if (cancel.signal.aborted) throw new Cancelled('Cancelled.')
    throw error
  } finally {
    terminal.close()
  }
}

function compare(options) {
  if (!Object.keys(options).length) return
  try {
    return estimate(options)
  } catch (error) {
    throw new UsageError(error.message)
  }
}

async function audit(args) {
  const flags = args.includes('--') ? args.slice(0, args.indexOf('--')) : args
  if (args.length === 0 || flags.includes('--help') || flags.includes('-h')) return help
  const { file, options, interactive, json } = parse(args)
  const estimate = compare(options)
  if (file !== '-' && !(await stat(file)).isFile()) throw new UsageError('Expected a regular file.')
  const data = await inspectExport(file === '-' ? process.stdin : createReadStream(file))
  const report = auditReport(data, interactive ? compare(await ask()) : estimate)
  return json ? JSON.stringify(report) : printReport(report)
}

// A downstream tool such as head may finish before it reads the report.
process.stdout.on('error', error => {
  if (error.code !== 'EPIPE') {
    console.error('Unable to write the report.')
    process.exitCode = 1
  }
})

try {
  console.log(await audit(process.argv.slice(2)))
} catch (error) {
  // Filesystem errors can include the full path. JSON decoder messages can quote source text.
  const reason = error instanceof Cancelled || error instanceof UsageError || error instanceof ExportIssue
    ? error.message
    : 'Unable to read the export. Check the file, permissions and input format.'
  console.error('Audit stopped. ' + reason)
  process.exitCode = error instanceof Cancelled ? 130 : error instanceof UsageError ? 2 : 1
}
