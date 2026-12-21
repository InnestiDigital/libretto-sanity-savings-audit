// An export can include unrelated drafts, multiple releases, and records in any order.
export class ExportIssue extends Error {}

const DRAFT = 1
const LIVE = 2
const VERSION = 4
const MULTIPLE = 8
const validId = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/
const assets = new Set(['sanity.imageAsset', 'sanity.fileAsset', 'sanity.videoAsset'])
const internal = new Set(['sanity.tree', 'sanity.directory', 'sanity.symlink', 'sanity.assist.task.status'])
const rowLimit = 8 * 1024 * 1024
const fieldLimit = 250_000
const byteLimit = 48 * 1024 * 1024

function identity(id) {
  if (id.startsWith('drafts.')) return [DRAFT, id.slice(7)]
  if (!id.startsWith('versions.')) return [LIVE, id]
  const separator = id.indexOf('.', 9)
  if (separator <= 9) throw new Error('incomplete release ID')
  return [VERSION, id.slice(separator + 1)]
}

function documentOf(bytes) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('expected UTF-8 text')
  }
  if (/^[ \r\t]*$/.test(text)) return
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('expected one complete JSON object')
  }
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('expected a document object')
  if (!Object.hasOwn(value, '_id') && ('error' in value || 'nextCursor' in value)) {
    throw new Error('export interrupted or paginated, supply a complete dataset')
  }
  if (typeof value._id !== 'string' || !validId.test(value._id)) {
    throw new Error('missing or invalid document ID')
  }
  if (typeof value._type !== 'string' || !value._type.trim()) throw new Error('missing document type')
  return value
}

// JSON-quoted keys distinguish a literal "a.b" and "a[]" from nesting and array steps.
function attributes() {
  const paths = new Set()
  let bytes = 0
  let userFields = 0
  function visit(value, path, user, depth) {
    if (depth > 100) throw new Error('more than 100 levels of nesting')
    const array = Array.isArray(value)
    const type = array ? 'array' : value === null ? 'null' : typeof value
    const key = type + ':' + path
    if (!paths.has(key)) {
      bytes += Buffer.byteLength(key)
      if (paths.size >= fieldLimit || bytes > byteLimit) throw new Error('attribute inventory exceeds the supported size')
      paths.add(key)
      if (user) userFields++
    }
    if (array) {
      for (const item of value) visit(item, path + '[]', user, depth + 1)
    } else if (type === 'object') {
      walk(value, path, user, depth + 1)
    }
  }
  function walk(object, prefix = '', user = true, depth = 1) {
    for (const name of Object.keys(object)) {
      visit(object[name], prefix + '[' + JSON.stringify(name) + ']', user && !name.startsWith('_'), depth)
    }
  }
  return { walk, counts: () => ({ distinctPathTypes: paths.size, excludingUnderscoreKeys: userFields }) }
}

function inventory() {
  const ids = new Set()
  const families = new Map()
  const fields = attributes()
  const excluded = { assets: 0, internal: 0 }
  const counts = { published: 0, drafts: 0, versions: 0 }
  const bytes = { published: 0, drafts: 0, versions: 0 }
  let idBytes = 0

  function add(row, first) {
    if (first && row[0] === 239 && row[1] === 187 && row[2] === 191) row = row.subarray(3)
    if (first && ((row[0] === 31 && row[1] === 139) || (row.includes(0) && row.toString('ascii', 257, 262) === 'ustar'))) {
      throw new Error('extract data.ndjson from the archive and audit that file')
    }
    const doc = documentOf(row)
    if (!doc) return
    const { _id: id, _type: type } = doc
    if (ids.has(id)) throw new Error('repeated document ID, use a single dataset')
    idBytes += Buffer.byteLength(id)
    if (ids.size >= 1_000_000 || idBytes > byteLimit) throw new Error('ID inventory exceeds the supported size')
    ids.add(id)
    const [state, base] = identity(id)
    if (!validId.test(base) || base.startsWith('drafts.') || base.startsWith('versions.')) throw new Error('invalid version identity')
    fields.walk(doc)
    if (assets.has(type)) {
      excluded.assets++
    } else if (internal.has(type) || type.startsWith('system.') || base.startsWith('system.')) {
      excluded.internal++
    } else {
      const prior = families.get(base)
      families.set(base, prior === undefined ? state : prior | state | MULTIPLE)
      const kind = state === LIVE ? 'published' : state === DRAFT ? 'drafts' : 'versions'
      counts[kind]++
      bytes[kind] += row.length
    }
  }

  function result() {
    if (!ids.size) throw new ExportIssue('No documents found. Check export access and supply an extracted NDJSON file.')
    let paired = 0
    let multiple = 0
    for (const state of families.values()) {
      if ((state & LIVE) && (state & DRAFT)) paired++
      if (state & MULTIPLE) multiple++
    }
    const content = counts.published + counts.drafts + counts.versions
    return {
      records: ids.size, excluded, content, ...counts, bytes,
      uniqueDocuments: families.size, documentsWithMultipleCopies: multiple, extraCopies: content - families.size,
      draftsWithPublished: paired, draftsWithoutPublished: counts.drafts - paired,
      draftsPer100Published: counts.published ? Math.floor((counts.drafts * 20_000 + counts.published) / (counts.published * 2)) / 100 : null,
      attributes: fields.counts(),
    }
  }
  return { add, result }
}

// Split bytes before decoding to cap memory even if a line never ends.
export async function inspectExport(source) {
  const data = inventory()
  let line = 1
  let parts = []
  let length = 0
  function push(part, end) {
    try {
      length += part.length
      if (length > rowLimit) throw new Error('record exceeds 8 MiB')
      if (part.length) parts.push(part)
      if (!end) return
      const row = parts.length === 1 ? parts[0] : Buffer.concat(parts, length)
      data.add(row.at(-1) === 13 ? row.subarray(0, -1) : row, line === 1)
      parts = []
      length = 0
      line++
    } catch (error) {
      throw new ExportIssue('Line ' + line + ': ' + error.message)
    }
  }
  for await (const chunk of source) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    let start = 0
    for (let end = bytes.indexOf(10); end !== -1; end = bytes.indexOf(10, start)) {
      push(bytes.subarray(start, end), true)
      start = end + 1
    }
    if (start < bytes.length) push(bytes.subarray(start), false)
  }
  if (length) push(Buffer.alloc(0), true)
  return data.result()
}
