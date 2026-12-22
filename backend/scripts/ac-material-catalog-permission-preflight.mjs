#!/usr/bin/env node

import { spawnSync } from 'node:child_process'

import {
  TARGET_DATABASE,
  TARGET_HOST,
} from './ac-material-catalog-index-safety.mjs'
import { normalizeMongoUri } from './ensure-ac-material-catalog-indexes.mjs'

export const EXIT_CODES = Object.freeze({
  ok: 0,
  configuration: 2,
  authentication: 3,
  read_permission: 4,
  connectivity: 5,
  missing_collection: 6,
  operational: 7,
})

export function validatePermissionDestination({ host, database, expectedHost }) {
  if (!expectedHost || expectedHost !== TARGET_HOST) throw new Error('ATLAS_EXPECTED_HOST inválido ou ausente.')
  if (host !== TARGET_HOST) throw new Error('Host do Atlas divergente.')
  if (database !== TARGET_DATABASE) throw new Error('Banco de destino divergente.')
}

export function classifyPermissionError(error) {
  if (error?.code === 18 || error?.code === 8000 || /authentication/i.test(error?.name ?? '')) return 'authentication'
  if (error?.code === 13 || /Unauthorized|not authorized/i.test(error?.name ?? '')) return 'read_permission'
  if (/Network|ServerSelection|DNS|Timeout/i.test(error?.name ?? '')) return 'connectivity'
  if (/Parse|Invalid/i.test(error?.name ?? '')) return 'configuration'
  return 'operational'
}

export function buildPermissionMongoInvocation(script, environment = process.env) {
  return {
    command: 'mongosh',
    args: ['--nodb', '--quiet', '--eval', script],
    options: { encoding: 'utf8', env: { ...environment }, shell: false },
  }
}

export function buildPermissionMongoScript() {
  return `
function category(error) {
  if (error && (error.code === 18 || error.code === 8000 || /authentication/i.test(error.name || ''))) return 'authentication'
  if (error && (error.code === 13 || /Unauthorized|not authorized/i.test(error.name || ''))) return 'read_permission'
  if (error && /Network|ServerSelection|DNS|Timeout/i.test(error.name || '')) return 'connectivity'
  return 'operational'
}
let target
try {
  target = connect(process.env.MONGODB_URI)
  const database = target.getName()
  if (database !== ${JSON.stringify(TARGET_DATABASE)}) {
    print(JSON.stringify({ ok: false, category: 'configuration' }))
  } else {
    const collections = {}
    for (const name of ['equipmenttypes', 'equipmentcatalogitems']) {
      try {
        const result = target.getCollection(name).findOne({}, { _id: 1 })
        // Com permissão somente leitura, findOne não distingue coleção vazia de
        // inexistente; metadados de coleção não são exigidos no preflight.
        collections[name] = result !== null
          ? { readAuthorized: true, status: 'documents_present', existence: 'known' }
          : { readAuthorized: true, status: 'empty_or_missing', existence: 'unknown' }
      } catch (error) {
        collections[name] = { readAuthorized: false, status: 'read_denied', category: category(error) }
      }
    }
    const denied = Object.values(collections).some((entry) => !entry.readAuthorized)
    print(JSON.stringify({
      ok: !denied,
      category: denied ? 'read_permission' : undefined,
      connectionAuthenticated: true,
      databaseValidated: database === ${JSON.stringify(TARGET_DATABASE)},
      database,
      collections,
    }))
  }
} catch (error) {
  print(JSON.stringify({ ok: false, category: category(error), errorName: error?.name ?? 'unknown' }))
} finally {
  if (target) {
    try { target.getMongo().close() } catch {}
  }
}
`
}

function safeJson(value) {
  try { return JSON.parse(value.trim()) } catch { return null }
}

function runMongoRead() {
  const invocation = buildPermissionMongoInvocation(buildPermissionMongoScript())
  const result = spawnSync(invocation.command, invocation.args, invocation.options)
  if (result.error) return { ok: false, category: 'connectivity', errorName: result.error.name }
  const report = safeJson(result.stdout)
  if (report) return report
  return { ok: false, category: result.status === 0 ? 'operational' : 'connectivity', errorName: 'InvalidPreflightOutput' }
}

export function main() {
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI ausente.')
    return EXIT_CODES.configuration
  }
  let parsed
  try {
    const uri = normalizeMongoUri(process.env.MONGODB_URI)
    const url = new URL(uri)
    parsed = { host: url.hostname, database: decodeURIComponent(url.pathname.replace(/^\//, '')) }
    validatePermissionDestination({ ...parsed, expectedHost: process.env.ATLAS_EXPECTED_HOST })
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Configuração inválida.')
    return EXIT_CODES.configuration
  }

  const report = runMongoRead()
  if (report.ok) {
    console.log(JSON.stringify(report, null, 2))
    return EXIT_CODES.ok
  }
  console.error(`Preflight não concluído: ${report.category ?? 'operational'}.`)
  return EXIT_CODES[report.category] ?? EXIT_CODES.operational
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main()
