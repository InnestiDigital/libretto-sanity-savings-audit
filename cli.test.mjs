import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const fixture = fileURLToPath(new URL('./example.ndjson', import.meta.url))
const secret = 'never-echo-this-data'
const one = JSON.stringify({ _id: secret, _type: 'work', [secret]: secret })
const run = (args, input = one) => spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', timeout: 5000 })
const flags = ['--domains', '1', '--usd-per-eur', '1.10']

test('piped exports produce only aggregate JSON and never invent a budget', () => {
  const result = run(['--json', '-'])
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.ok(!result.stdout.includes(secret))
  const report = JSON.parse(result.stdout)
  assert.equal(report.inventory.published, 1)
  assert.equal(report.estimate, null)
})

test('reads an extracted dataset and reconciles monthly and annual billing with explicit FX', () => {
  const args = [fixture, ...flags, '--seats', '3']
  const monthly = run(args)
  assert.equal(monthly.status, 0)
  assert.match(monthly.stdout, /annual savings +\$25\.20/)
  assert.ok(!monthly.stdout.includes('catalogue.a'))
  const annual = run([...args, '--json', '--billing', 'annual'])
  const report = JSON.parse(annual.stdout)
  assert.equal(report.estimate.savingsAnnualUsd, '111.00')
  assert.equal(report.inventory.drafts, 2)
  assert.deepEqual(report.estimate, JSON.parse(run(['-', ...args.slice(1), '--json', '--billing', 'annual']).stdout).estimate)
})

test('invoice mode preserves increases and equality in human output', () => {
  assert.match(run(['-', ...flags, '--monthly-usd', '0']).stdout, /annual increase +\$514\.80/)
  assert.match(run(['-', ...flags, '--monthly-usd', '42.90']).stdout, /annual costs are equal/)
  assert.match(run(['--help']).stdout, /NDJSON/)
})

test('help takes precedence over a file and other flags until the option terminator', () => {
  for (const flag of ['--help', '-h']) {
    const result = run([secret, flag])
    assert.equal(result.status, 0)
    assert.match(result.stdout, /-h, --help/)
    assert.equal(run(['--', flag]).status, 1)
  }
})

test('recognizes compressed and tar archives without echoing their contents', () => {
  const tar = Buffer.alloc(512)
  tar.write(secret)
  tar.write('ustar', 257)
  for (const file of [Buffer.from([31, 139, 8, 10]), tar]) {
    const result = run(['-'], file)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /extract data\.ndjson/)
    assert.ok(!result.stderr.includes(secret))
    assert.equal(result.stdout, '')
  }
})

test('the first malformed row fails the whole audit without disclosing any private text', () => {
  for (const [args, input] of [
    [['-'], one + '\n{"leak":"' + secret + '",}'],
    [['-', '--json'], one + '\n' + one],
    [[fixture + secret], ''],
    [['-'], '{"error":{"description":"' + secret + '"}}'],
    [['-'], ''],
  ]) {
    const out = run(args, input)
    assert.equal(out.status, 1)
    assert.equal(out.stdout, '')
    assert.ok(!out.stderr.includes(secret) && !out.stderr.includes(fixture))
  }
})

test('rejects invalid options, ambiguous costs and impossible terminal prompts', () => {
  for (const args of [
    ['--' + secret, '-'], ['--seats', secret, ...flags, '-'], ['-', '--json', '--json'],
    [fixture, '--interactive'], ['-', '--interactive'], ['-', fixture], [fixture, '--monthly-usd', '1'],
    [fixture, ...flags, '--seats', '2', '--monthly-usd', '25'], [fixture, '--usd-per-eur'],
  ]) {
    const out = run(args)
    assert.equal(out.status, 2)
    assert.equal(out.stdout, '')
    assert.ok(!out.stderr.includes(secret) && !out.stderr.includes(fixture))
  }
})
