import test from 'node:test'
import assert from 'node:assert/strict'
import { buildConversation, turnHeadline, endedText } from '../src/shared/conversation-view.ts'

let seq = 0
const frame = (
  event,
  { message = null, payload = null, toolName = null, toolCallId = null, durationMs = null } = {}
) => ({
  event,
  id: ++seq,
  data: {
    projectId: 'p',
    runId: 'r',
    chainId: 'c',
    sessionId: 's',
    attemptId: 1,
    type: event === 'thoughts_execute' ? 'thinking' : 'process',
    status: 'analyze',
    message,
    summaryMissing: !message,
    details: { payload, toolName, toolCallId, durationMs, truncated: false }
  }
})
const progress = (text) =>
  frame('thoughts_execute', { message: text, payload: { phase: 'before_tools' } })
const started = (id, stepIndex) =>
  frame('tool_call_info', {
    toolName: 'audit_read_step',
    toolCallId: id,
    payload: { input: { stepIndex } }
  })
const done = (id, stepIndex) =>
  frame('tool_call_info', {
    toolName: 'audit_read_step',
    toolCallId: id,
    durationMs: 3.4,
    payload: {
      input: { stepIndex },
      output: { filePath: 'src/main/java/Web.java', startLine: 10, endLine: 22, complete: true }
    }
  })

test('a model round with several tool responses becomes one turn closed by the decision', () => {
  seq = 0
  const frames = [
    frame('queued'),
    frame('analyzing'),
    progress('先核对这一步的源码和参数来源。'),
    started('a', 0),
    done('a', 0),
    progress('先核对这一步的源码和参数来源。'),
    started('b', 1),
    done('b', 1),
    progress('再看最后一步。'),
    started('c', 2),
    done('c', 2),
    frame('thoughts_execute', { message: '完成当前轮检查', payload: { round: 1 } }),
    frame('completed', { payload: { verdict: 'unknown' } })
  ]
  const view = buildConversation(frames)
  assert.equal(view.items.length, 1)
  const [turn] = view.items
  assert.equal(turn.kind, 'turn')
  assert.equal(turn.closed, true)
  assert.equal(turn.reasoning, 4)
  assert.equal(turn.toolCount, 3)
  assert.equal(turnHeadline(turn), '推理了 4 次，执行了 3 次工具')
  assert.equal(turn.summary, '完成当前轮检查')
  // Repeated identical progress notes are shown once.
  assert.deepEqual(
    turn.steps.filter((s) => s.kind === 'note').map((s) => s.text),
    ['先核对这一步的源码和参数来源。', '再看最后一步。']
  )
  const tools = turn.steps.filter((s) => s.kind === 'tool')
  assert.deepEqual(
    tools.map((t) => [t.label, t.target, t.state, t.durationMs]),
    [
      ['读取路径源码', '第 1 步 · Web.java:10–22', 'done', 3],
      ['读取路径源码', '第 2 步 · Web.java:10–22', 'done', 3],
      ['读取路径源码', '第 3 步 · Web.java:10–22', 'done', 3]
    ]
  )
  assert.equal(view.activeTool, undefined)
  assert.deepEqual(view.ended, { event: 'completed' })
})

test('an open turn exposes the running tool, keeps notices in place and continue rounds split turns', () => {
  seq = 0
  const view = buildConversation([
    progress('读取第一步'),
    started('a', 0),
    done('a', 0),
    frame('thoughts_execute', { message: null, payload: { round: 1, next: '核对防护代码' } }),
    frame('validation_info', {
      message: '结论校验发现具体问题，正在预算内纠错一次',
      payload: { validation: { field: 'quotes' }, canRetry: true }
    }),
    frame('validation_info', {
      message: '已补齐JSON闭合符号，继续严格校验结论与证据',
      payload: { edits: [] }
    }),
    started('b', 1)
  ])
  assert.deepEqual(
    view.items.map((i) => i.kind),
    ['turn', 'notice', 'notice', 'turn']
  )
  assert.equal(view.items[0].next, '核对防护代码')
  assert.equal(view.items[1].tone, 'warn')
  assert.equal(view.items[2].tone, 'info')
  assert.equal(view.items[3].closed, false)
  assert.equal(turnHeadline(view.items[3]), '执行了 1 次工具')
  assert.equal(view.activeTool?.state, 'running')
  assert.equal(view.activeTool?.target, '第 2 步')
})

test('failed and stopped sessions end with a plain-language notice', () => {
  seq = 0
  const view = buildConversation([
    progress('读取第一步'),
    started('a', 0),
    frame('tool_call_info', {
      toolName: 'audit_static_scan',
      toolCallId: 'm',
      durationMs: 28,
      message: '本地能力暂不可用，保留缺口并继续源码核查',
      payload: { input: { stepIndex: 0 }, output: { status: 'unavailable' } }
    }),
    frame('stopped', { payload: { errorCode: 'AGENT_NO_PROGRESS' } })
  ])
  const [turn, notice] = view.items
  assert.equal(turn.closed, true)
  assert.equal(turn.steps.find((s) => s.id === 'm').state, 'unavailable')
  assert.equal(notice.tone, 'error')
  assert.match(notice.text, /^本次审查已停止：模型连续几轮没有拿到新证据/)
  assert.match(endedText('failed', 'MODEL_NETWORK_FAILED'), /检查所选模型的地址/)
  assert.equal(view.activeTool, undefined)
})
