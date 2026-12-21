import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { inspectExport } from './inventory.mjs'

const record = (id, fields = {}) => JSON.stringify({ _id: id, _type: 'entry', ...fields })
const batch = (...ids) => inspectExport([ids.map(id => record(id)).join('\n')])

test('reports separate counts for documents, duplicate copies, drafts and release versions', async () => {
  const x = await inspectExport(createReadStream(new URL('./example.ndjson', import.meta.url)))
  assert.deepEqual({ ...x, bytes: undefined }, {
    records: 6, content: 5, published: 2, drafts: 2, versions: 1, bytes: undefined,
    uniqueDocuments: 3, documentsWithMultipleCopies: 1, extraCopies: 2, draftsWithPublished: 1,
    draftsWithoutPublished: 1, draftsPer100Published: 100, excluded: { assets: 1, internal: 0 },
    attributes: { distinctPathTypes: 7, excludingUnderscoreKeys: 5 },
  })
})

test('interleaved dotted IDs match only the same document, even across release-only copies', async () => {
  const a = await batch('versions.r.a.b', 'versions.s.a.b', 'drafts.b', 'b', 'drafts.x.y', 'a', 'versions.s.x.y')
  assert.equal(a.uniqueDocuments, 4)
  assert.equal(a.extraCopies, 3)
  assert.equal(a.documentsWithMultipleCopies, 3)
  assert.equal(a.draftsWithPublished, 1)
  assert.equal(a.draftsWithoutPublished, 1)
  assert.equal((await batch('drafts.b')).draftsPer100Published, null)
  const b = await batch('a', 'drafts.a', 'b', 'versions.r.b')
  assert.equal(b.documentsWithMultipleCopies, 2)
  assert.equal(b.extraCopies, 2)
})

test('paths group array members but never conflate literals, nested keys, types, or locales', async () => {
  const first = record('a', {
    sections: [{ heading: 'A', body: 'B' }, { heading: 'C' }, { callout: { heading: 'D' } }],
  })
  const simple = await inspectExport([first])
  assert.deepEqual(simple.attributes, { distinctPathTypes: 8, excludingUnderscoreKeys: 6 })
  const second = record('b', {
    sections: [{ heading: 1, _key: 'k' }, null, null, false],
    'sections[]': {}, 'sections[].heading': 1, translated: { en: 'text', it: 'testo' },
  })
  const combined = await inspectExport([first + '\n' + second])
  assert.deepEqual(combined.attributes, { distinctPathTypes: 17, excludingUnderscoreKeys: 14 })
  const tricky = await inspectExport(['{"_id":"__proto__","_type":"entry","__proto__":{"k":true},"constructor":[],"x":null}'])
  assert.deepEqual(tricky.attributes, { distinctPathTypes: 6, excludingUnderscoreKeys: 2 })
})

test('distinguishes known platform records from plugin content and measures fields on all records', async () => {
  const types = [
    'sanity.fileAsset', 'sanity.imageAsset', 'sanity.videoAsset', 'sanity.tree', 'sanity.directory',
    'sanity.symlink', 'sanity.assist.task.status', 'system.secret', 'mux.videoAsset', 'sanity.assist.schemaType.annotation',
  ]
  const rows = types.map((_type, i) => record('doc' + i, { _type, ['path' + i]: null }))
  const data = await inspectExport([rows.join('\n')])
  assert.deepEqual(data.excluded, { assets: 3, internal: 5 })
  assert.equal(data.published, 2)
  assert.equal(data.attributes.excludingUnderscoreKeys, 10)
})

test('counts UTF-8 bytes without BOM, CRLF or blank lines, even for one-byte chunks', async () => {
  const row = record('a', { title: 'Una città 📚' })
  const draft = record('drafts.a')
  const bytes = Buffer.from('\ufeff' + row + '\r\n \t\n' + draft)
  const data = await inspectExport(Array.from(bytes, b => Buffer.of(b)))
  assert.deepEqual(data.bytes, { published: Buffer.byteLength(row), drafts: Buffer.byteLength(draft), versions: 0 })
  assert.equal(data.records, 2)
})

test('rejects invalid rows, partial exports and repeated IDs without exposing source values', async () => {
  for (const bad of [
    'null', '[]', '{}', 'true', 'broken', '{"_type":"entry"}', '{"_id":"test"}',
    '{"error":{"description":"secret"}}', '{"nextCursor":"secret"}', '\ufeff' + record('b'),
    record('a'), record('versions..private'), record('drafts.'), record('drafts.-item'),
    record('versions.r.-item'), record('versions.r.drafts.a'), Buffer.of(0xff),
  ]) {
    await assert.rejects(inspectExport([record('a'), '\n\n', bad]), error =>
      /^Line 3:/.test(error.message) && !/private|broken|secret|item/.test(error.message))
  }
  await assert.rejects(inspectExport(['\r\n\n ']), /No documents/)
  await assert.rejects(inspectExport([Buffer.alloc(8 * 1024 * 1024), 'a']), /8 MiB/)
  const nested = Array.from({ length: 101 }).reduce(acc => [acc], 1)
  await assert.rejects(inspectExport([record('deep', { a: nested })]), /100 levels/)
})

test('rounds draft copies per 100 at the decimal half without carrying field values forward', async () => {
  function* many() {
    for (let i = 0; i < 20_000; i++) yield record('key' + i) + '\n'
    for (let i = 0; i < 201; i++) yield record('drafts.key' + i) + '\n'
  }
  assert.equal((await inspectExport(many())).draftsPer100Published, 1.01)
})
