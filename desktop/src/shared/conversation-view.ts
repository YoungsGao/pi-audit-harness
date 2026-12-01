import type { StreamFrame } from './sse-contracts'
import { analysisErrorHelp } from './analysis-view.ts'

// Display model for the chat-style review timeline. It only reads public fields already
// stored for the stream: progress notes, decision summaries and tool receipts. Provider
// reasoning content is never part of a frame, so it cannot appear here.

export type ToolState = 'running' | 'done' | 'failed' | 'unavailable' | 'partial'
export interface ToolStep {
  kind: 'tool'
  id: string
  label: string
  target?: string
  state: ToolState
  durationMs?: number
  note?: string
}
export interface NoteStep {
  kind: 'note'
  id: string
  text: string
}
export interface NoticeStep {
  kind: 'notice'
  id: string
  text: string
  tone: 'info' | 'warn'
}
export type TurnStep = ToolStep | NoteStep | NoticeStep
export interface ConversationTurn {
  kind: 'turn'
  id: number
  reasoning: number
  toolCount: number
  steps: TurnStep[]
  summary?: string
  next?: string
  closed: boolean
}
export interface ConversationNotice {
  kind: 'notice'
  id: number
  text: string
  tone: 'info' | 'warn' | 'error'
}
export type ConversationItem = ConversationTurn | ConversationNotice
export interface ConversationView {
  items: ConversationItem[]
  reasoning: number
  toolCount: number
  activeTool?: ToolStep
  ended?: { event: StreamFrame['event']; errorCode?: string }
}

const toolLabels: Record<string, string> = {
  audit_read_step: '读取路径源码',
  audit_static_scan: '静态扫描核对',
  audit_find_related: '查找关联函数',
  audit_read_related: '读取关联源码'
}
const directionLabels: Record<string, string> = {
  definition: '定义',
  incoming: '调用方',
  outgoing: '被调用方'
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const fileName = (path: string): string => path.split(/[\\/]/).at(-1) || path

export function toolLabel(name: string): string {
  return toolLabels[name] ?? '执行取证工具'
}

function describeTarget(
  name: string,
  input: Record<string, unknown>,
  output: Record<string, unknown>
): string | undefined {
  const parts: string[] = []
  const step = typeof input.stepIndex === 'number' ? input.stepIndex : output.stepIndex
  if (typeof step === 'number') parts.push(`第 ${step + 1} 步`)
  if (name === 'audit_find_related' && typeof input.direction === 'string')
    parts.push(directionLabels[input.direction] ?? input.direction)
  if (
    typeof output.filePath === 'string' &&
    typeof output.startLine === 'number' &&
    typeof output.endLine === 'number'
  )
    parts.push(`${fileName(output.filePath)}:${output.startLine}–${output.endLine}`)
  return parts.length ? parts.join(' · ') : undefined
}

function toolState(payload: Record<string, unknown>, hasDuration: boolean): ToolState {
  const output = record(payload.output)
  if (payload.errorCode || output.status === 'failed') return 'failed'
  if (output.status === 'unavailable') return 'unavailable'
  if (output.status === 'partial' || output.complete === false) return 'partial'
  if (hasDuration || payload.output !== undefined) return 'done'
  return 'running'
}

/** Groups stored frames into turns. A turn ends with the model's continue/finish decision. */
export function buildConversation(frames: readonly StreamFrame[]): ConversationView {
  const items: ConversationItem[] = []
  let current: ConversationTurn | undefined
  let reasoning = 0,
    toolCount = 0
  let ended: ConversationView['ended']
  const open = (id: number): ConversationTurn => {
    if (!current) {
      current = { kind: 'turn', id, reasoning: 0, toolCount: 0, steps: [], closed: false }
      items.push(current)
    }
    return current
  }
  for (const frame of frames) {
    const info = record(frame.data.details)
    const payload = record(info.payload)
    const note = frame.data.message?.trim() || undefined
    if (frame.event === 'thoughts_execute') {
      const turn = open(frame.id)
      turn.reasoning++
      reasoning++
      if (payload.phase === 'before_tools') {
        const previous = turn.steps.findLast((s): s is NoteStep => s.kind === 'note')
        if (note && previous?.text !== note)
          turn.steps.push({ kind: 'note', id: 'note:' + frame.id, text: note })
      } else {
        turn.summary = note
        if (typeof payload.next === 'string' && payload.next.trim()) turn.next = payload.next.trim()
        turn.closed = true
        current = undefined
      }
    } else if (frame.event === 'tool_call_info' && typeof info.toolName === 'string') {
      const turn = open(frame.id)
      const key = typeof info.toolCallId === 'string' ? info.toolCallId : 'frame:' + frame.id
      const name = info.toolName
      const input = record(payload.input)
      const output = record(payload.output)
      const index = turn.steps.findIndex((s) => s.kind === 'tool' && s.id === key)
      const previous = index >= 0 ? (turn.steps[index] as ToolStep) : undefined
      const step: ToolStep = {
        kind: 'tool',
        id: key,
        label: toolLabel(name),
        target: describeTarget(name, input, output) ?? previous?.target,
        state: toolState(payload, typeof info.durationMs === 'number'),
        durationMs:
          typeof info.durationMs === 'number' ? Math.round(info.durationMs) : previous?.durationMs,
        note: note ?? previous?.note
      }
      if (index >= 0) turn.steps[index] = step
      else {
        turn.steps.push(step)
        turn.toolCount++
        toolCount++
      }
    } else if (frame.event === 'request_info' || frame.event === 'validation_info') {
      if (!note) continue
      // Retries and rejected conclusions carry a validation issue; syntax fixes do not.
      const tone = frame.event === 'request_info' || 'validation' in payload ? 'warn' : 'info'
      if (current)
        current.steps.push({ kind: 'notice', id: 'notice:' + frame.id, text: note, tone })
      else items.push({ kind: 'notice', id: frame.id, text: note, tone })
    } else if (['failed', 'timed_out', 'stopped', 'cancelled', 'completed'].includes(frame.event)) {
      const code = typeof payload.errorCode === 'string' ? payload.errorCode : undefined
      ended = { event: frame.event, ...(code ? { errorCode: code } : {}) }
      if (current) current.closed = true
      current = undefined
      if (frame.event !== 'completed')
        items.push({
          kind: 'notice',
          id: frame.id,
          tone: 'error',
          text: endedText(frame.event, code)
        })
    }
  }
  const last = items.at(-1)
  const activeTool =
    last?.kind === 'turn' && !last.closed
      ? (last.steps.findLast((s) => s.kind === 'tool' && s.state === 'running') as
          ToolStep | undefined)
      : undefined
  return {
    items,
    reasoning,
    toolCount,
    ...(activeTool ? { activeTool } : {}),
    ...(ended ? { ended } : {})
  }
}

const endedReasons: Record<string, string> = {
  RUN_USER_STOP: '已按你的要求停止',
  AGENT_NO_PROGRESS: '模型连续几轮没有拿到新证据，已自动结束',
  AGENT_ROUND_LIMIT: '模型没有在允许的轮次内给出结论',
  AGENT_TOOL_LIMIT: '工具调用次数达到本次审查的上限',
  AGENT_REQUEST_LIMIT: '模型请求次数达到本次审查的上限',
  AGENT_EVIDENCE_LIMIT: '读取的源码总量达到本次审查的上限',
  AGENT_TIMEOUT: '审查用时超过上限'
}
export function endedText(event: StreamFrame['event'], code?: string): string {
  const head =
    event === 'timed_out'
      ? '本次审查超时结束'
      : event === 'stopped'
        ? '本次审查已停止'
        : event === 'cancelled'
          ? '本次审查已取消'
          : '本次审查没有完成'
  if (!code) return head + '，风险仍未知。'
  const reason = endedReasons[code] ?? analysisErrorHelp(code)
  return `${head}：${reason.replace(/[。.]$/, '')}。风险仍未知，可以调整后重新审查。（${code}）`
}

export function turnHeadline(turn: Pick<ConversationTurn, 'reasoning' | 'toolCount'>): string {
  const parts = [
    turn.reasoning ? `推理了 ${turn.reasoning} 次` : '',
    turn.toolCount ? `执行了 ${turn.toolCount} 次工具` : ''
  ].filter(Boolean)
  return parts.join('，') || '正在准备'
}

export const toolStateLabels: Record<ToolState, string> = {
  running: '进行中',
  done: '已完成',
  failed: '失败',
  unavailable: '暂不可用',
  partial: '材料不完整'
}
