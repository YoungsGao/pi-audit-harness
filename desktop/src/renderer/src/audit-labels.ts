import type { PathDetail, PathSummary, ScanRun } from '../../shared/scan-contracts'
import { templateTitles } from './template-titles'

// Plain-language labels shared by the task tree and the chat view.

export function pathTitle(path: Pick<PathSummary, 'ruleId'>): string {
  if (!path.ruleId) return '手工调查点'
  return Object.hasOwn(templateTitles, path.ruleId) ? templateTitles[path.ruleId] : path.ruleId
}

export type PathTone = 'pending' | 'running' | 'danger' | 'safe' | 'unknown' | 'failed'
export function pathTone(path: Pick<PathSummary, 'status' | 'verdict'>): PathTone {
  if (path.status === 'pending') return 'pending'
  if (path.status === 'analyzing') return 'running'
  if (path.status === 'failed' || path.status === 'invalid') return 'failed'
  if (path.verdict === 'dangerous') return 'danger'
  if (path.verdict === 'safe') return 'safe'
  return 'unknown'
}

export const pathToneLabel: Record<PathTone, string> = {
  pending: '待审查',
  running: '审查中',
  danger: '有风险',
  safe: '已阻断',
  unknown: '证据不足',
  failed: '未完成'
}

export function pathEntry(sourceRef: string | null): { method: string; location: string } | null {
  const match = sourceRef?.match(/^(?:http-entry-candidate|method-boundary):([^#]+)#([^@]+)@(.+)$/)
  if (!match) return null
  const [, owner, method, location] = match
  return {
    method: owner.split('.').at(-1) + '.' + method,
    location: location.split(/[\\/]/).at(-1) ?? location
  }
}

/** Short function chain such as `export → search → query → executeQuery`. */
export function pathChain(detail: Pick<PathDetail, 'steps'>, max = 5): string {
  const names = detail.steps.map((s) => s.edge.functionName)
  const sink = detail.steps.at(-1)?.edge.calledFunctionName
  if (sink) names.push(sink)
  const short = names.filter(Boolean).map((n) => n.split(/[.#]/).slice(-2).join('.'))
  if (short.length <= max) return short.join(' → ')
  return [...short.slice(0, 2), '…', ...short.slice(-(max - 2))].join(' → ')
}

export function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const now = new Date()
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === now.toDateString()) return '今天 ' + time
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return '昨天 ' + time
  return (
    date.toLocaleDateString('zh-CN', {
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
      month: 'numeric',
      day: 'numeric'
    }) +
    ' ' +
    time
  )
}

export type RunTone = 'running' | 'danger' | 'done' | 'pending' | 'failed' | 'empty'
export function runTone(run: ScanRun): RunTone {
  if (run.state === 'scanning' || run.paths.analyzing > 0) return 'running'
  if (run.state === 'failed') return 'failed'
  if (run.state === 'empty' || run.paths.total === 0) return 'empty'
  if (run.paths.dangerous > 0) return 'danger'
  if (run.paths.pending > 0) return 'pending'
  return 'done'
}

export function runSummary(run: ScanRun): string {
  if (run.state === 'scanning') return '正在扫描源码'
  if (run.state === 'failed') return '准备失败'
  if (run.state === 'empty' || run.paths.total === 0) return '未发现候选路径'
  const parts = [`${run.paths.total} 条路径`]
  if (run.paths.analyzing) parts.push(`${run.paths.analyzing} 条审查中`)
  if (run.paths.dangerous) parts.push(`${run.paths.dangerous} 条有风险`)
  else if (run.paths.pending === run.paths.total) parts.push('尚未审查')
  else if (run.paths.pending) parts.push(`${run.paths.pending} 条待审查`)
  else parts.push('已全部审查')
  return parts.join(' · ')
}
