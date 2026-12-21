// One Growth project at monthly rates (https://www.sanity.io/pricing, 2026-12-21)
// and one Libretto workspace. Export counts are descriptive, never billing inputs.
const growthFields = ['datasets', 'credits', 'bandwidth-gb', 'hosting-usd']
const rateScale = 1_000_000n

function option(options, key, fallback) {
  const value = Object.hasOwn(options, key) ? options[key] : fallback
  if (typeof value !== 'string') throw new Error('Provide a value for --' + key + '.')
  return value
}

function count(options, key, min, max, fallback) {
  const value = option(options, key, fallback)
  if (/^(0|[1-9][0-9]{0,6})$/.test(value)) {
    const n = BigInt(value)
    if (n >= min && n <= max) return n
  }
  throw new Error(`Use a whole number from ${min} to ${max} for --${key}.`)
}

function decimal(key, value) {
  const isRate = key === 'usd-per-eur'
  const places = isRate ? 6 : 2
  const match = /^(0|[1-9][0-9]{0,6})(?:\.([0-9]{1,6}))?$/.exec(value)
  const fraction = match?.[2] ?? ''
  if (match && fraction.length <= places) {
    const units = BigInt(match[1] + fraction.padEnd(places, '0'))
    if (units <= 1_000_000n * (isRate ? rateScale : 100n) && (!isRate || units > 0n)) return units
  }
  if (isRate) throw new Error('Use a positive --usd-per-eur rate up to 1000000 with at most 6 decimal places.')
  throw new Error(`Use 0 to 1000000 with up to ${places} decimal places for --${key}.`)
}

function money(cents) {
  if (cents < 0n) return '-' + money(-cents)
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

const lines = charges => Object.fromEntries(Object.entries(charges).map(([name, cents]) => [name, money(cents)]))
const total = charges => Object.values(charges).reduce((sum, amount) => sum + amount, 0n)
const excess = (n, included) => n > included ? n - included : 0n

function current(options) {
  const invoice = Object.hasOwn(options, 'monthly-usd')
  if (invoice === Object.hasOwn(options, 'seats')) throw new Error('Specify exactly one of --monthly-usd or --seats.')
  if (invoice) {
    if (growthFields.some(key => Object.hasOwn(options, key))) {
      throw new Error('Use --monthly-usd alone for current costs, including hosting and usage.')
    }
    const amount = decimal('monthly-usd', option(options, 'monthly-usd'))
    return { source: 'invoice', inputs: { 'monthly-usd': money(amount) }, charges: { invoice: amount } }
  }

  const seats = count(options, 'seats', 1n, 50n)
  const datasets = count(options, 'datasets', 1n, 4n, '2')
  const credits = count(options, 'credits', 0n, 1_000_000n, '0')
  const bandwidth = count(options, 'bandwidth-gb', 0n, 1_000_000n, '0')
  const hosting = decimal('hosting-usd', option(options, 'hosting-usd', '0'))
  return {
    source: 'growth',
    inputs: {
      seats: String(seats), datasets: String(datasets), credits: String(credits),
      'bandwidth-gb': String(bandwidth), 'hosting-usd': money(hosting),
    },
    charges: {
      seats: 1500n * seats, extraDatasets: 99900n * excess(datasets, 2n),
      extraCredits: 5n * excess(credits, 1000n), extraBandwidth: 30n * excess(bandwidth, 100n), hosting,
    },
  }
}

function workspace(domains, billing, monthlyAi) {
  const annual = billing === 'annual'
  const plan = domains === 0n ? 'sandbox' : domains === 1n ? 'production' : 'roster'
  const subscription = annual
    ? { sandbox: 0n, production: 39000n, roster: 152000n }
    : { sandbox: 0n, production: 3900n, roster: 14900n }
  const periods = annual ? 1n : 12n
  return {
    plan,
    charges: {
      subscription: subscription[plan] * periods,
      extraDomains: excess(domains, 5n) * (annual ? 24500n : 2400n) * periods,
      ai: monthlyAi * 12n,
    },
  }
}

export function estimate(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Provide cost options.')
  const usdPerEur = option(options, 'usd-per-eur')
  const rate = decimal('usd-per-eur', usdPerEur)
  const domains = count(options, 'domains', 0n, 55n)
  const billing = option(options, 'billing', 'monthly')
  if (billing !== 'monthly' && billing !== 'annual') throw new Error('Use monthly or annual for --billing.')
  const monthlyAi = decimal('ai-eur', option(options, 'ai-eur', '0'))
  const { source, inputs, charges } = current(options)
  const libretto = workspace(domains, billing, monthlyAi)
  const monthlyUsd = total(charges)
  const annualEur = total(libretto.charges)
  // Convert the full year once, rounding a half-cent up.
  const annualUsd = (annualEur * rate + rateScale / 2n) / rateScale
  return {
    source, billing, plan: libretto.plan, domains: Number(domains), usdPerEur,
    currentMonthlyUsd: money(monthlyUsd), currentAnnualUsd: money(monthlyUsd * 12n),
    librettoAnnualEur: money(annualEur), librettoAnnualUsd: money(annualUsd),
    savingsAnnualUsd: money(monthlyUsd * 12n - annualUsd),
    assumptions: { ...inputs, 'usd-per-eur': usdPerEur, domains: String(domains), billing, 'ai-eur': money(monthlyAi) },
    breakdown: { currentMonthlyUsd: lines(charges), librettoAnnualEur: lines(libretto.charges) },
  }
}
