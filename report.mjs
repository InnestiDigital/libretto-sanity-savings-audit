const caveats = [
  'Counts describe one export. Only documents present in this file can be paired.',
  'Attribute estimates include arrays, objects and null. Each path and JSON type counts once.',
  'Excluded records and attribute estimates may differ from the vendor dashboard.',
]
const budgetNotes = [
  'Rate table checked 2026-12-21. Confirm current prices before making a decision.',
  'Prices use your inputs and a constant exchange rate. Counts never trigger charges.',
  'Check plan fit, taxes, hosting, usage, discounts and migration costs before deciding.',
  'A free source plan may suffice. Use the invoice option to model it.',
]

export function auditReport(inventory, cost) {
  return {
    format: 1, inventory, estimate: cost ?? null,
    assumptions: cost ? [...caveats, ...budgetNotes] : caveats,
  }
}

function difference(value) {
  if (value === '0.00') return 'The estimated annual costs are equal.'
  if (value.startsWith('-')) return 'Estimated annual increase    $' + value.slice(1)
  return 'Estimated annual savings     $' + value
}

function charges(items, symbol) {
  return Object.entries(items).map(([name, value]) => {
    const words = name.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase())
    return words + ' ' + symbol + value
  }).join(' · ')
}

function projection(cost) {
  const basis = cost.source === 'growth' ? 'Growth model' : 'Current bill'
  const plan = { sandbox: 'Sandbox', production: 'Client Production', roster: 'Studio Roster Pack' }[cost.plan]
  return [
    'Annual comparison · USD ' + cost.usdPerEur + ' per EUR',
    '  ' + basis + ' · $' + cost.currentMonthlyUsd + ' / month · $' + cost.currentAnnualUsd + ' / year',
    '    Per month · ' + charges(cost.breakdown.currentMonthlyUsd, '$'),
    '  Libretto ' + plan + ' · ' + cost.billing + ' billing · ' + cost.domains + ' custom domain(s)',
    '    Per year · ' + charges(cost.breakdown.librettoAnnualEur, '€'),
    '    Total · €' + cost.librettoAnnualEur + ' / year · $' + cost.librettoAnnualUsd + ' / year',
    '',
    '  ' + difference(cost.savingsAnnualUsd),
    '',
    '  Inputs · ' + Object.entries(cost.assumptions).map(([key, value]) => '--' + key + ' ' + value).join(' '),
  ]
}

export function printReport({ inventory: data, estimate, assumptions }) {
  const { excluded, bytes, attributes } = data
  return [
    'Libretto · Offline dataset audit',
    '',
    '  Export records             ' + data.records,
    '  Excluded assets            ' + excluded.assets,
    '  Excluded internal records  ' + excluded.internal,
    '',
    '  Published                  ' + data.published + '  (' + bytes.published + ' bytes)',
    '  Drafts                     ' + data.drafts + '  (' + bytes.drafts + ' bytes)',
    '    With a published copy    ' + data.draftsWithPublished,
    '    Without a published copy ' + data.draftsWithoutPublished,
    '  Release versions           ' + data.versions + '  (' + bytes.versions + ' bytes)',
    '  Distinct documents         ' + data.uniqueDocuments,
    '  With multiple copies       ' + data.documentsWithMultipleCopies + '  (' + data.extraCopies + ' extra copies)',
    '  Drafts per 100 published   ' + (data.draftsPer100Published ?? 'n/a'),
    '',
    '  Dataset path/type pairs    ' + attributes.distinctPathTypes,
    '  Without underscore fields  ' + attributes.excludingUnderscoreKeys,
    '',
    ...(estimate ? projection(estimate) : [
      'To compare annual costs use --interactive or supply --monthly-usd, --domains and --usd-per-eur.',
    ]),
    '',
    ...assumptions,
  ].join('\n')
}
