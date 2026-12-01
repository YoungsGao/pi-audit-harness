import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentHarness } from './agent-harness.mjs'
import { auditRequest } from '../src/main/audit-client.ts'
import { startHttpServer } from '../src/service/http-server.ts'
import { PathAnalysisService } from '../src/service/chains/path-analysis.ts'

const privateSource = 'class Private { String value = "EXCLUDED_SOURCE_MARKER"; }'
const config = { id: 'model', revision: 1, modelId: 'fixture' }

test('scoped send uses the same run, excludes files from MCP and provider payloads, and rejects stale scopes', async (t) => {
  const h = await createAgentHarness(
    t,
    'continue',
    {},
    { extraSources: { 'Private.java': privateSource }, taskFocus: '核对本次审查重点' }
  )
  const scope = { ...h.scope, modelConfigId: 'model' }
  const pathId = h.prepared.pathIds[0]
  const initial = await h.chains.action('disclosure', scope)
  const fileIndexes = [0]
  const chosen = await h.chains.action('disclosure', { ...scope, fileIndexes })
  assert.equal(chosen.fileCount, 1)
  assert.notEqual(chosen.scopeKey, initial.scopeKey)
  const server = await startHttpServer('fixture-token', {
    chainAction: (action, input, signal) => h.chains.action(action, input, signal)
  })
  t.after(() => server.close())
  const previewSource = (filePath) =>
    auditRequest(server.port, 'fixture-token', 'sourcePreview', { ...h.scope, filePath })
  assert.match((await previewSource('Private.java')).data.text, /EXCLUDED_SOURCE_MARKER/)
  assert.equal((await previewSource('../Private.java')).error.code, 'QUERY_FILE_OUT_OF_SCOPE')
  assert.equal(h.model.requests.length, 0)
  let checked = false
  h.chains.analysis = new PathAnalysisService(
    h.repo,
    h.query,
    async (input, signal) => {
      const context = await input.mcpBackend.context(signal)
      assert.deepEqual(
        context.files.map((f) => f.filePath),
        ['Demo.java']
      )
      assert.ok(!JSON.stringify(context).includes('EXCLUDED_SOURCE_MARKER'))
      checked = true
      return h.reviewer(input, signal)
    },
    true
  )
  const input = {
    ...scope,
    pathId,
    fileIndexes,
    scopeKey: chosen.scopeKey,
    previousScopeKey: initial.scopeKey
  }
  await h.chains.action('analyze', input)
  await h.chains.analysis.waitForIdle()
  assert.ok(checked)
  assert.ok(h.model.requests.length)
  assert.ok(!JSON.stringify(h.model.requests).includes('EXCLUDED_SOURCE_MARKER'))
  assert.ok(JSON.stringify(h.model.requests).includes('核对本次审查重点'))
  assert.equal(h.repo.scans.runs(scope.projectId).runs.length, 1)
  assert.throws(
    () =>
      h.repo.scans.disclosure.beforeSend(initial, pathId, 1, {
        ...config,
        baseUrl: initial.baseUrl
      }),
    { code: 'DISCLOSURE_SCOPE_CHANGED' }
  )
  await assert.rejects(h.chains.action('analyze', input), { code: 'DISCLOSURE_SCOPE_CHANGED' })
})

test('changing files mid-attempt stops the old context, keeps the path, and permits later additions', async (t) => {
  const h = await createAgentHarness(
    t,
    'continue',
    {},
    { extraSources: { 'Private.java': privateSource } }
  )
  const scope = { ...h.scope, modelConfigId: 'model' },
    pathId = h.prepared.pathIds[0]
  const grants = h.repo.scans.disclosure
  let entered
  const firstStarted = new Promise((resolve) => {
    entered = resolve
  })
  let attempts = 0
  const contexts = []
  h.chains.analysis = new PathAnalysisService(
    h.repo,
    h.query,
    async (input, signal) => {
      attempts++
      contexts.push((await input.mcpBackend.context(signal, false)).files.map((f) => f.filePath))
      if (attempts === 1) {
        const interrupted = new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        )
        entered()
        await interrupted
      }
      throw Error('local fixture ends attempt')
    },
    true
  )
  const initial = await h.chains.action('disclosure', scope)
  await h.chains.action('analyze', {
    ...scope,
    pathId,
    scopeKey: initial.scopeKey,
    previousScopeKey: initial.scopeKey
  })
  await firstStarted
  const reduced = await h.chains.action('disclosure', { ...scope, fileIndexes: [0] })
  await h.chains.action('analyze', {
    ...scope,
    pathId,
    scopeKey: reduced.scopeKey,
    previousScopeKey: initial.scopeKey,
    fileIndexes: [0]
  })
  await h.chains.analysis.waitForIdle()
  assert.deepEqual(contexts, [['Demo.java', 'Private.java'], ['Demo.java']])
  const history = await h.chains.action('history', { ...h.scope, pathId })
  assert.equal(history.sessions.length, 2)
  assert.equal(history.sessions[1].state, 'stop')
  const empty = await h.chains.action('disclosure', { ...scope, fileIndexes: [] })
  await h.chains.action('authorize', {
    ...scope,
    pathId,
    scopeKey: empty.scopeKey,
    previousScopeKey: reduced.scopeKey,
    fileIndexes: []
  })
  await assert.rejects(h.chains.action('analyze', { ...scope, pathId }), {
    code: 'DISCLOSURE_PATH_FILES_REQUIRED'
  })
  assert.throws(
    () => grants.beforeSend(reduced, pathId, 2, { ...config, baseUrl: initial.baseUrl }),
    { code: 'DISCLOSURE_SCOPE_CHANGED' }
  )
  await h.chains.action('analyze', {
    ...scope,
    pathId,
    scopeKey: initial.scopeKey,
    previousScopeKey: empty.scopeKey,
    fileIndexes: [0, 1]
  })
  await h.chains.analysis.waitForIdle()
  assert.deepEqual(contexts[2], ['Demo.java', 'Private.java'])
  assert.equal(h.repo.scans.runs(scope.projectId).runs.length, 1)
})
