import assert from 'node:assert/strict'
import test from 'node:test'
import { estimate } from './cost.mjs'

const common = { domains: '1', 'usd-per-eur': '1.10' }
const growth = { ...common, seats: '3' }
const invoice = { ...common, 'monthly-usd': '0' }

test('matches the monthly pricing example and records every input needed to repeat it', () => {
  const cost = estimate(growth)
  assert.deepEqual(cost, {
    source: 'growth', billing: 'monthly', plan: 'production', domains: 1, usdPerEur: '1.10',
    currentMonthlyUsd: '45.00', currentAnnualUsd: '540.00',
    librettoAnnualEur: '468.00', librettoAnnualUsd: '514.80', savingsAnnualUsd: '25.20',
    assumptions: { ...growth, billing: 'monthly', 'ai-eur': '0.00', datasets: '2', credits: '0', 'bandwidth-gb': '0', 'hosting-usd': '0.00' },
    breakdown: {
      currentMonthlyUsd: { seats: '45.00', extraDatasets: '0.00', extraCredits: '0.00', extraBandwidth: '0.00', hosting: '0.00' },
      librettoAnnualEur: { subscription: '468.00', extraDomains: '0.00', ai: '0.00' },
    },
  })
  assert.deepEqual(estimate(JSON.parse(JSON.stringify(cost)).assumptions), cost)
  assert.equal(estimate({ ...growth, billing: 'annual' }).savingsAnnualUsd, '111.00')
})

test('charges only usage beyond the Growth allowances and adds hosting once', () => {
  const included = { ...growth, seats: '2', credits: '1000', 'bandwidth-gb': '100' }
  assert.equal(estimate(included).currentMonthlyUsd, '30.00')
  const cost = estimate({ ...included, datasets: '3', credits: '1001', 'bandwidth-gb': '102', 'hosting-usd': '20.20' })
  assert.deepEqual(cost.breakdown.currentMonthlyUsd, {
    seats: '30.00', extraDatasets: '999.00', extraCredits: '0.05', extraBandwidth: '0.60', hosting: '20.20',
  })
  assert.equal(cost.currentMonthlyUsd, '1049.85')
  assert.equal(cost.currentAnnualUsd, '12598.20')
  assert.equal(estimate({ ...growth, seats: '1', datasets: '1' }).currentMonthlyUsd, '15.00')
})

test('uses the workspace price for the selected interval and adds monthly AI even on annual plans', () => {
  for (const [domains, plan, monthly, annual] of [
    ['0', 'sandbox', '0.00', '0.00'],
    ['1', 'production', '468.00', '390.00'],
    ['2', 'roster', '1788.00', '1520.00'],
    ['5', 'roster', '1788.00', '1520.00'],
    ['6', 'roster', '2076.00', '1765.00'],
    ['55', 'roster', '16188.00', '13770.00'],
  ]) {
    const cost = estimate({ ...invoice, domains })
    assert.equal(cost.plan, plan)
    assert.equal(cost.librettoAnnualEur, monthly)
    assert.equal(estimate({ ...invoice, domains, billing: 'annual' }).librettoAnnualEur, annual)
  }
  const cost = estimate({ ...invoice, billing: 'annual', domains: '6', 'ai-eur': '0.29' })
  assert.deepEqual(cost.breakdown.librettoAnnualEur, { subscription: '1520.00', extraDomains: '245.00', ai: '3.48' })
  assert.equal(cost.librettoAnnualEur, '1768.48')
})

test('accepts a zero invoice and keeps a negative difference when the new plan costs more', () => {
  const cost = estimate(invoice)
  assert.equal(cost.source, 'invoice')
  assert.deepEqual(cost.breakdown.currentMonthlyUsd, { invoice: '0.00' })
  assert.equal(cost.savingsAnnualUsd, '-514.80')
  assert.equal(estimate({ ...invoice, domains: '0' }).savingsAnnualUsd, '0.00')
  const paid = estimate({ ...invoice, 'monthly-usd': '99.9' })
  assert.equal(paid.currentAnnualUsd, '1198.80')
  assert.equal(paid.savingsAnnualUsd, '684.00')
  assert.deepEqual(estimate(JSON.parse(JSON.stringify(paid)).assumptions), paid)
})

test('rounds USD once, half up at the annual cent, even above safe integer intermediate products', () => {
  assert.equal(estimate({ ...invoice, 'usd-per-eur': '1.0001' }).librettoAnnualUsd, '468.05')
  const annual = { ...invoice, billing: 'annual' }
  assert.equal(estimate({ ...annual, 'usd-per-eur': '1.000499' }).savingsAnnualUsd, '-390.19')
  assert.equal(estimate({ ...annual, 'usd-per-eur': '1.000500' }).savingsAnnualUsd, '-390.20')
  const large = estimate({
    domains: '55', 'usd-per-eur': '999999.999999', 'ai-eur': '1000000.00',
    seats: '50', datasets: '4', credits: '1000000', 'bandwidth-gb': '1000000', 'hosting-usd': '1000000',
  })
  assert.equal(large.currentAnnualUsd, '16232016.00')
  assert.equal(large.librettoAnnualUsd, '12016187999987.98')
  assert.equal(estimate({ ...invoice, 'usd-per-eur': '0.000001' }).librettoAnnualUsd, '0.00')
})

test('requires a rate, domain count and a single source, even for zero amounts', () => {
  for (const input of [null, [], {}, { seats: '1', domains: '0' }, { seats: '1', 'usd-per-eur': '1' }, common]) {
    assert.throws(() => estimate(input), Error)
  }
  for (const key of ['seats', 'datasets', 'credits', 'bandwidth-gb', 'hosting-usd']) {
    assert.throws(() => estimate({ ...invoice, [key]: '1' }), Error)
  }
})

test('rejects invalid quantities, precision and coercions without displaying supplied values', () => {
  for (const [key, values] of Object.entries({
    'usd-per-eur': ['0', '0.000000', '-1', '1.0000001', '1000000.000001', '1e-2', ' 1', '1\n', 1],
    domains: ['56', '1.0', '0x1', '01', '-1', true, null],
    seats: ['0', '51', '1.5', '', ' 1', '2 ', '+3', 3],
    datasets: ['0', '5', '1.0'],
    credits: ['-1', '0.5', '1000001', '9'.repeat(10000)],
    'bandwidth-gb': ['0.1', '1000001', '1e3'],
    billing: ['', 'yearly', 'Monthly', undefined],
    'monthly-usd': ['.50', '0.', '0.001', '-5', '1000000.01', '1,200.20', 0],
    'ai-eur': ['12.001', 'NaN', '1000001', '2.30 '],
    'hosting-usd': ['Infinity', '1e3', '-0.01', '1000000.01'],
  })) {
    const options = key === 'monthly-usd' ? invoice : growth
    for (const value of [...values, 'private-sample']) {
      assert.throws(() => estimate({ ...options, [key]: value }),
        error => error instanceof Error && error.message.includes('--' + key) && !error.message.includes('private-sample'))
    }
  }
})
