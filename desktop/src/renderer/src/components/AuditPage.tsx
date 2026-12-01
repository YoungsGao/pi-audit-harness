import { useCallback, useEffect, useRef, useState } from 'react'
import { ConversationSendCard } from './ConversationSendCard'
import { ModelsPage } from './ModelsPage'
import { SourceDisclosure } from './SourceDisclosure'
import { ManualRiskForm } from './ManualRiskForm'
import { AuditReviewEditor } from './AuditReviewEditor'
import type { ReviewSelection } from './AuditReviewEditor'
import { RunReviewPanel } from './RunReviewPanel'
import { RunControlPanel } from './RunControlPanel'
import type { DisclosureScope } from '../../../shared/input-enhancements'
import { AnalysisStreamPanel } from './AnalysisStreamPanel'
import { CallChainDetail } from './CallChainDetail'
import {
  detailSelectionKey,
  parseDetailSelection,
  pathOutcome,
  publicAnalysisText
} from '../../../shared/path-detail-view'
import type { DetailTab } from '../../../shared/path-detail-view'
import type { RunState } from '../../../shared/agent-contracts'
import { analysisErrorHelp } from '../../../shared/analysis-view'
import type { SourceProject } from '../../../shared/source-contracts'
import type { ModelCatalog } from '../../../shared/model-settings'
import type { ApiResult } from '../../../shared/service-protocol'
import type {
  AuditAction,
  AuditData,
  ScanRun,
  ScanCatalog,
  ScanStatistics,
  PathList,
  PathDetail,
  PreparedScan,
  PathStatus
} from '../../../shared/scan-contracts'
import {
  formatTime,
  pathChain,
  pathEntry,
  pathTitle,
  pathTone,
  pathToneLabel,
  runSummary
} from '../audit-labels'

function unwrap<T>(result: ApiResult<T>): T {
  if (!result.ok)
    throw new Error(`${result.error.code}：${result.error.message}（请求 ${result.requestId}）`)
  return result.data
}
async function request<T extends AuditData>(action: AuditAction, input: unknown): Promise<T> {
  return unwrap(await window.audit.audit(action, input)) as T
}
const statusLabel: Record<PathStatus, string> = {
  pending: '待分析',
  analyzing: '分析中',
  completed: '已完成',
  failed: '失败',
  unresolved: '证据不足',
  invalid: '无效调用链'
}
const scanLabel: Record<string, string> = {
  scanning: '预处理中',
  ready: '预处理完成',
  partial: '部分完成',
  empty: '零命中',
  failed: '预处理失败'
}
const verdictLabel = { unknown: '未知', safe: '当前路径已阻断', dangerous: '静态证据支持风险' }
/** Remembers chat vs. professional workbench between visits. */
export const viewKey = 'audit.view.v1'

export interface AuditEntry {
  projectId: string
  runId?: string
  /** Open the "new task" form instead of the latest task. */
  startNew?: boolean
}

export function AuditPage({
  entryProject = '',
  entryRun = '',
  startNew = false,
  onProjects,
  onSelectionChange,
  onRunsChanged
}: {
  entryProject?: string
  entryRun?: string
  startNew?: boolean
  onProjects: () => void
  onSelectionChange?: (projectId: string, runId: string) => void
  onRunsChanged?: () => void
}): React.JSX.Element {
  const [view, setViewState] = useState<'chat' | 'workbench'>(() => {
    try {
      return localStorage.getItem(viewKey) === 'workbench' ? 'workbench' : 'chat'
    } catch {
      return 'chat'
    }
  })
  const setView = (next: 'chat' | 'workbench'): void => {
    setViewState(next)
    try {
      localStorage.setItem(viewKey, next)
    } catch {
      // Storage can be disabled; the view then falls back to the chat default.
    }
  }
  const [taskFocus, setTaskFocus] = useState('')
  const [modelSetup, setModelSetup] = useState(false)
  const [startOpen, setStartOpen] = useState(startNew)
  const focusEvidence = useRef(false)
  useEffect(() => {
    if (view === 'workbench' && focusEvidence.current) {
      document.querySelector('.audit-detail')?.scrollIntoView({ block: 'start' })
      focusEvidence.current = false
    }
  }, [view])
  const [reviewSelection, setReviewSelection] = useState<
    (ReviewSelection & { projectId: string }) | null
  >(null)
  const [disclosure, setDisclosure] = useState<DisclosureScope | null>(null)
  const onDisclosureChange = useCallback(
    (scope: DisclosureScope | null) => setDisclosure(scope),
    []
  )
  const [initialSelection] = useState(() => {
    try {
      return parseDetailSelection(localStorage.getItem(detailSelectionKey))
    } catch {
      return null
    }
  })
  const restoreSelection = useRef(initialSelection)
  // A task picked from the sidebar wins over the remembered selection, once.
  const entryTask = useRef(
    entryProject && entryRun ? { projectId: entryProject, runId: entryRun } : null
  )
  const [detailTab, setDetailTab] = useState<DetailTab>(initialSelection?.tab ?? 'path')
  const [sourcesLoaded, setSourcesLoaded] = useState(false)
  const [projects, setProjects] = useState<SourceProject[]>([]),
    [models, setModels] = useState<ModelCatalog | null>(null)
  const [projectId, setProjectId] = useState(''),
    [runId, setRunId] = useState(''),
    [pathId, setPathId] = useState(''),
    [modelId, setModelId] = useState('')
  const [runs, setRuns] = useState<ScanRun[]>([]),
    [listing, setListing] = useState<PathList | null>(null),
    [stats, setStats] = useState<ScanStatistics | null>(null),
    [detail, setDetail] = useState<PathDetail | null>(null),
    [runState, setRunState] = useState<RunState | null>(null),
    [readError, setReadError] = useState(''),
    [readAt, setReadAt] = useState('')
  const [offset, setOffset] = useState(0),
    [revision, refresh] = useState(0),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('选择已登记项目，预处理生成调用链；不会自动调用模型。'),
    [error, setError] = useState('')
  const mounted = useRef(false),
    locked = useRef(false),
    selectionEpoch = useRef(0)
  const selectionChange = useRef(onSelectionChange)
  useEffect(() => {
    selectionChange.current = onSelectionChange
  }, [onSelectionChange])
  useEffect(() => {
    selectionChange.current?.(projectId, runId)
  }, [projectId, runId])
  useEffect(() => {
    mounted.current = true
    let active = true
    void Promise.all([window.audit.listSources(), window.audit.getModelCatalog()])
      .then(([sources, catalog]) => {
        if (!active) return
        setProjects(unwrap(sources).projects)
        setSourcesLoaded(true)
        const data = unwrap(catalog)
        setModels(data)
        setModelId(data.selection.configId ?? data.models[0]?.configId ?? '')
        if (entryProject && unwrap(sources).projects.some((p) => p.projectId === entryProject))
          setProjectId(entryProject)
        else if (
          initialSelection &&
          unwrap(sources).projects.some((p) => p.projectId === initialSelection.projectId)
        )
          setProjectId(initialSelection.projectId)
        else setProjectId(unwrap(sources).projects[0]?.projectId ?? '')
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : '读取项目与模型失败')
      })
    return () => {
      active = false
      mounted.current = false
    }
  }, [initialSelection, entryProject])
  useEffect(() => {
    let active = true
    const epoch = selectionEpoch.current
    if (projectId)
      void request<ScanCatalog>('runs', { projectId })
        .then(async (data) => {
          if (!active || epoch !== selectionEpoch.current) return
          const saved =
            restoreSelection.current?.projectId === projectId ? restoreSelection.current : null
          const entry = entryTask.current?.projectId === projectId ? entryTask.current : null
          const restoredRun = data.runs.find((run) => run.runId === (entry?.runId ?? saved?.runId))
          let restoredPath = ''
          if (restoredRun && saved && saved.runId === restoredRun.runId) {
            try {
              await request<PathDetail>('detail', {
                projectId,
                runId: restoredRun.runId,
                pathId: saved.pathId
              })
              restoredPath = saved.pathId
            } catch (e) {
              if (!(e instanceof Error && e.message.startsWith('CHAIN_NOT_FOUND：'))) throw e
            }
          }
          if (!active || epoch !== selectionEpoch.current) return
          restoreSelection.current = null
          entryTask.current = null
          setRuns(data.runs)
          setRunId(restoredRun?.runId ?? data.runs[0]?.runId ?? '')
          setPathId(restoredPath)
        })
        .catch((e: unknown) => {
          if (active) setError(e instanceof Error ? e.message : '读取任务失败')
        })
    return () => {
      active = false
    }
  }, [projectId])
  useEffect(() => {
    if (
      !detail ||
      detail.projectId !== projectId ||
      detail.runId !== runId ||
      detail.pathId !== pathId
    )
      return
    try {
      localStorage.setItem(
        detailSelectionKey,
        JSON.stringify({ projectId, runId, pathId, tab: detailTab })
      )
    } catch {
      // Storage can be disabled; SQLite history remains available through explicit selection.
    }
  }, [projectId, runId, pathId, detailTab, detail])
  useEffect(() => {
    let active = true,
      inFlight = false
    const read = async (): Promise<void> => {
      if (!projectId || !runId || inFlight) return
      inFlight = true
      try {
        const [paths, totals, history, current, state] = await Promise.all([
          request<PathList>('list', { projectId, runId, limit: 20, offset }),
          request<ScanStatistics>('statistics', { projectId, runId }),
          request<ScanCatalog>('runs', { projectId }),
          pathId
            ? request<PathDetail>('detail', { projectId, runId, pathId })
            : Promise.resolve(null),
          request<RunState>('runState', { projectId, runId })
        ])
        if (!active) return
        setListing(paths)
        setStats(totals)
        setRuns(history.runs)
        setDetail(current)
        setRunState(state)
        setReadError('')
        setReadAt(new Date().toLocaleTimeString())
        if (totals.analyzing === 0)
          setMessage((previous) =>
            previous.startsWith('后端正在串行')
              ? `本批待办处理已结束：失败 ${totals.failed} 条，仍待分析 ${totals.pending} 条；风险未知 ${totals.unknown} 条。`
              : previous
          )
        if (current && current.status !== 'analyzing')
          setMessage((previous) =>
            previous.startsWith('路径已由后端领取')
              ? `当前路径审阅已结束：${statusLabel[current.status]}。结果与统计已从数据库读取。`
              : previous
          )
        if (!pathId && paths.paths[0]) setPathId(paths.paths[0].pathId)
      } catch (e) {
        if (active)
          setReadError(
            (e instanceof Error ? e.message : '读取调用链失败') +
              ` · projectId=${projectId} / runId=${runId} / chainId=${pathId || '未选择'}`
          )
      } finally {
        inFlight = false
      }
    }
    void read()
    const timer = setInterval(() => {
      void read()
    }, 2000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [projectId, runId, pathId, offset, revision])
  async function action(work: () => Promise<void>): Promise<void> {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      if (mounted.current) {
        setError(
          (e instanceof Error ? e.message : '操作失败') +
            ` · projectId=${projectId || '尚未生成'} / runId=${runId || '尚未生成'} / chainId=${pathId || '尚未生成'}`
        )
        setMessage('本次操作未确认成功。请查看错误原因并刷新数据库状态。')
        refresh((n) => n + 1)
        if (projectId)
          void request<ScanCatalog>('runs', { projectId })
            .then((data) => {
              if (mounted.current) setRuns(data.runs)
            })
            .catch(() => {})
      }
    } finally {
      locked.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const onReviewChange = useCallback(
    (selection: ReviewSelection | null) =>
      setReviewSelection(selection ? { ...selection, projectId } : null),
    [projectId]
  )
  // Keep the sidebar's task summaries in step with review progress.
  const runsChanged = useRef(onRunsChanged)
  useEffect(() => {
    runsChanged.current = onRunsChanged
  }, [onRunsChanged])
  const progressKey = stats
    ? [runId, stats.analyzing, stats.pending, stats.dangerous, stats.completed].join(':')
    : ''
  useEffect(() => {
    if (progressKey) runsChanged.current?.()
  }, [progressKey])
  function selectProject(value: string): void {
    if (value === projectId) return
    restoreSelection.current = null
    entryTask.current = null
    selectionEpoch.current++
    setTaskFocus('')
    setMessage('可以开始本地准备。')
    setProjectId(value)
    setRunId('')
    setPathId('')
    setRuns([])
    setListing(null)
    setStats(null)
    setDetail(null)
    setRunState(null)
    setReadError('')
    setReadAt('')
    setOffset(0)
    setError('')
    setStartOpen(false)
  }
  function selectRun(value: string): void {
    setRunId(value)
    setPathId('')
    setDetail(null)
    setListing(null)
    setStats(null)
    setRunState(null)
    setReadError('')
    setReadAt('')
    setOffset(0)
    setStartOpen(false)
  }
  function selectPath(value: string): void {
    setPathId(value)
    setDetail(null)
  }
  const selectedRun = runs.find((run) => run.runId === runId)
  const activeModelId = selectedRun?.modelConfigId || modelId
  const canSend =
    disclosure?.authorized === true &&
    disclosure.projectId === projectId &&
    disclosure.runId === runId &&
    disclosure.configId === activeModelId
  const project = projects.find((p) => p.projectId === projectId)
  const showStart = view === 'workbench' || !runId || startOpen
  const currentDetail =
    detail && detail.pathId === pathId && detail.runId === runId && detail.projectId === projectId
      ? detail
      : null
  const currentEntry = pathEntry(currentDetail?.sourceRef ?? null)
  const step = !projectId
    ? 0
    : !selectedRun || showStart || selectedRun.state === 'scanning'
      ? 1
      : !currentDetail || currentDetail.status === 'pending'
        ? 2
        : 3
  const prepareButton = (
    <button
      className="button-primary"
      disabled={
        busy ||
        !projectId ||
        selectedRun?.state === 'scanning' ||
        reviewSelection?.projectId !== projectId
      }
      onClick={() =>
        void action(async () => {
          setMessage(
            view === 'chat'
              ? '正在扫描源码，查找可能有风险的调用路径…'
              : '正在校验源码、提取调用并写入候选队列…'
          )
          const prepared = await request<PreparedScan>('prepare', {
            projectId,
            ...(view === 'chat' && taskFocus.trim() ? { taskFocus: taskFocus.trim() } : {}),
            templateRefs: reviewSelection?.templateRefs,
            projectReviewRevision: reviewSelection?.projectReviewRevision
          })
          if (!mounted.current) return
          const history = await request<ScanCatalog>('runs', { projectId })
          selectionEpoch.current++
          setRuns(history.runs)
          setRunId(prepared.runId)
          setStats(null)
          setListing(null)
          setRunState(null)
          setReadError('')
          setPathId('')
          setDetail(null)
          setOffset(0)
          setStartOpen(false)
          refresh((n) => n + 1)
          onRunsChanged?.()
          setMessage(
            view === 'chat'
              ? prepared.pathIds.length
                ? `扫描完成：找到 ${prepared.pathIds.length} 条需要审查的调用路径。选择一条，确认材料后发送给模型。`
                : '扫描完成：本次规则没有找到候选路径。'
              : `${scanLabel[prepared.state]}：${prepared.candidateCount} 个候选 Sink，${prepared.pathIds.length} 条待调查路径。`
          )
        })
      }
    >
      {busy
        ? '操作进行中…'
        : view === 'workbench'
          ? '预处理并生成调用链'
          : runId
            ? '开始新的审查任务'
            : '审查这个项目'}
    </button>
  )
  const reviewOptions = projectId && (
    <details className="review-options" key={projectId} open={view === 'workbench' || undefined}>
      <summary>
        审查指引 · 按路径自动匹配
        {reviewSelection?.projectId === projectId &&
          reviewSelection.templateRefs.length > 0 &&
          ` · 已补充 ${reviewSelection.templateRefs.length} 个模板`}
      </summary>
      <AuditReviewEditor
        key={projectId}
        projectId={projectId}
        disabled={busy}
        onChange={onReviewChange}
      />
    </details>
  )
  if (sourcesLoaded && !projects.length && !error) {
    return (
      <section className="card audit-page audit-empty" data-view={view}>
        <h2>先添加一个源码项目</h2>
        <p>导入 Java 项目后，即可创建审查任务、查看证据和保存结论。</p>
        <button className="button-primary" onClick={onProjects}>
          导入 Java 源码项目
        </button>
      </section>
    )
  }
  return (
    <div className="audit-page" data-view={view}>
      <div className="audit-toolbar">
        <div className="audit-controls">
          <label>
            源码项目
            <select
              aria-label="审计项目"
              value={projectId}
              disabled={busy}
              onChange={(e) => selectProject(e.target.value)}
            >
              <option value="">请选择已登记项目</option>
              {projects.map((p) => (
                <option key={p.projectId} value={p.projectId}>
                  {p.projectName} · {p.projectId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            审查任务
            <select
              aria-label="审计任务"
              value={runId}
              disabled={busy || !runs.length}
              onChange={(e) => selectRun(e.target.value)}
            >
              <option value="">尚无任务</option>
              {runs.map((r) => (
                <option key={r.runId} value={r.runId}>
                  {formatTime(r.createdAt)} · {runSummary(r)} · {r.runId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="audit-toolbar-actions">
          <nav className="audit-view-switch" aria-label="审计视图">
            <button disabled={busy} aria-pressed={view === 'chat'} onClick={() => setView('chat')}>
              对话审计
            </button>
            <button
              disabled={busy}
              aria-pressed={view === 'workbench'}
              onClick={() => setView('workbench')}
            >
              专业工作台
            </button>
          </nav>
          <button
            className="button-quiet"
            disabled={busy}
            onClick={() =>
              void action(async () => {
                const [sources, catalog] = await Promise.all([
                  window.audit.listSources(),
                  window.audit.getModelCatalog()
                ])
                if (!mounted.current) return
                setProjects(unwrap(sources).projects)
                setSourcesLoaded(true)
                setModels(unwrap(catalog))
                refresh((n) => n + 1)
                onRunsChanged?.()
                setMessage('已刷新项目、模型和数据库状态')
              })
            }
          >
            刷新项目与状态
          </button>
        </div>
      </div>
      {view === 'chat' && (
        <ol className="audit-stepper" aria-label="审查步骤">
          {['选择源码项目', '扫描候选路径', '确认材料并发送', '查看审查结论'].map((label, i) => (
            <li
              key={label}
              data-state={i < step ? 'done' : i === step ? 'active' : 'todo'}
              aria-current={i === step ? 'step' : undefined}
            >
              <span className="stepper-index">{i < step ? '✓' : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
      )}
      {showStart ? (
        <section className="card audit-start" aria-label="审计工作台">
          <div className="audit-heading">
            <div>
              <h2>
                {view === 'workbench'
                  ? '项目调用链'
                  : runId
                    ? '开始新的审查任务'
                    : project
                      ? `审查「${project.projectName}」`
                      : '准备审查'}
              </h2>
              <p className="muted">
                {view === 'chat'
                  ? '应用先在本机扫描源码，找出外部输入可能流向数据库查询、命令执行或文件读写的调用路径。这一步不会把源码发给任何模型。'
                  : '从实际源码生成候选路径，保留每条路径的独立证据与结论。'}
              </p>
            </div>
          </div>
          {reviewOptions}
          {view === 'chat' && projectId && (
            <label className="audit-intent">
              本次审查重点（可选）
              <textarea
                value={taskFocus}
                maxLength={1000}
                disabled={busy}
                onChange={(e) => setTaskFocus(e.target.value)}
                placeholder="例如：重点核对订单查询的权限检查"
              />
            </label>
          )}
          <div className="review-actions">
            {prepareButton}
            {view === 'chat' && runId && (
              <button disabled={busy} onClick={() => setStartOpen(false)}>
                返回当前任务
              </button>
            )}
          </div>
          <p role="status" data-testid="audit-message">
            {message}
          </p>
          {error && <p role="alert">{error}</p>}
          {sourcesLoaded && !projects.length && (
            <p className="muted">
              还没有登记任何源码项目。<button onClick={onProjects}>导入 Java 源码项目</button>
            </p>
          )}
          {view === 'workbench' && selectedRun && (
            <div className="audit-run-meta">
              <span className="audit-badge">{scanLabel[selectedRun.state]}</span>
              <span>规则：{selectedRun.rulesVersion}</span>
              <p>源码指纹：{selectedRun.sourceStamp}</p>
              {selectedRun.errorCode && (
                <p role="alert">
                  {selectedRun.errorCode} · {analysisErrorHelp(selectedRun.errorCode)}
                  <br />
                  projectId={projectId} / runId={runId}
                </p>
              )}
              <ul>
                {selectedRun.warnings.map((w, i) => (
                  <li key={i}>
                    {w.code}：{w.filePath ? w.filePath + ' · ' : ''}
                    {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : (
        selectedRun && (
          <section className="card audit-task" aria-label="审查任务">
            <div className="audit-task-head">
              <div>
                <h2>{project?.projectName ?? '审查任务'}</h2>
                <p className="muted">
                  {formatTime(selectedRun.createdAt)} 创建 · {runSummary(selectedRun)}
                </p>
              </div>
              <button disabled={busy} onClick={() => setStartOpen(true)}>
                + 新建审查任务
              </button>
            </div>
            {stats && stats.paths > 0 && (
              <ul className="audit-chips" aria-label="任务概况">
                <li>
                  候选路径 <strong>{stats.paths}</strong>
                </li>
                <li data-tone="danger">
                  有风险 <strong>{stats.dangerous}</strong>
                </li>
                <li data-tone="safe">
                  已阻断 <strong>{stats.safe}</strong>
                </li>
                <li data-tone="pending">
                  待审查 <strong>{stats.pending}</strong>
                </li>
                {stats.analyzing > 0 && (
                  <li data-tone="running">
                    审查中 <strong>{stats.analyzing}</strong>
                  </li>
                )}
              </ul>
            )}
            <p role="status" data-testid="audit-message" className="audit-task-message">
              {message}
            </p>
            {error && <p role="alert">{error}</p>}
          </section>
        )
      )}
      {view === 'chat' ? (
        !showStart && (
          <>
            {readError && <p role="alert">{readError}</p>}
            {selectedRun?.state === 'empty' && (
              <p role="status" className="conversation-empty">
                本次规则在所选项目中没有找到候选路径。这只说明内置规则没有命中，不代表项目一定安全。
              </p>
            )}
            {selectedRun?.state === 'failed' && (
              <p role="alert">
                准备失败：
                {selectedRun.errorCode
                  ? analysisErrorHelp(selectedRun.errorCode) + `（${selectedRun.errorCode}）`
                  : '请查看专业工作台记录'}
              </p>
            )}
            <div className="audit-conversation-layout">
              {listing && listing.paths.length > 0 && (
                <section className="card path-picker" aria-label="候选路径">
                  <div className="path-picker-head">
                    <h2>候选路径</h2>
                    <span>共 {listing.total} 条</span>
                  </div>
                  <ul className="path-cards">
                    {listing.paths.map((p, i) => {
                      const entry = pathEntry(p.sourceRef)
                      const tone = pathTone(p)
                      return (
                        <li key={p.pathId}>
                          <button
                            className="path-card"
                            aria-pressed={p.pathId === pathId}
                            disabled={busy}
                            onClick={() => selectPath(p.pathId)}
                          >
                            <span className="path-card-index">{offset + i + 1}</span>
                            <span className="path-card-body">
                              <strong>
                                {entry ? publicAnalysisText(entry.method) : pathTitle(p)}
                              </strong>
                              {entry && <small>{pathTitle(p)}</small>}
                            </span>
                            <span className="path-chip" data-tone={tone} title={pathOutcome(p)}>
                              {pathToneLabel[tone]}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                    {pathId && !listing.paths.some((p) => p.pathId === pathId) && (
                      <li>
                        <button className="path-card" aria-pressed="true" disabled>
                          <span className="path-card-index">·</span>
                          <span className="path-card-body">
                            <strong>已保存的路径</strong>
                            <small>不在当前页中</small>
                          </span>
                        </button>
                      </li>
                    )}
                  </ul>
                  {listing.total > 20 && (
                    <div className="audit-pager">
                      <button
                        disabled={busy || offset === 0}
                        onClick={() => {
                          setOffset(Math.max(0, offset - 20))
                          setListing(null)
                          selectPath('')
                        }}
                      >
                        上一页
                      </button>
                      <span>
                        {offset + 1}–{offset + listing.paths.length} / {listing.total}
                      </span>
                      <button
                        disabled={busy || offset + 20 >= listing.total}
                        onClick={() => {
                          setOffset(offset + 20)
                          setListing(null)
                          selectPath('')
                        }}
                      >
                        下一页
                      </button>
                    </div>
                  )}
                </section>
              )}
              {currentDetail && (
                <div className="conversation-thread">
                  <div className="card conversation-review">
                    <section className="conversation-task" aria-label="审查目标">
                      <div className="conversation-task-head">
                        <div>
                          <span className="conversation-task-label">审查目标</span>
                          <h2>{pathTitle(currentDetail)}</h2>
                          {currentEntry && (
                            <p className="conversation-entry">
                              <span>
                                入口 <code>{publicAnalysisText(currentEntry.method)}</code>
                              </span>
                              <span>{publicAnalysisText(currentEntry.location)}</span>
                            </p>
                          )}
                        </div>
                        <div className="conversation-actions">
                          <button
                            className="button-quiet"
                            disabled={busy}
                            onClick={() => {
                              setDetailTab('evidence')
                              focusEvidence.current = true
                              setView('workbench')
                            }}
                          >
                            查看路径证据
                          </button>
                          {currentDetail.status === 'analyzing' && (
                            <button
                              className="button-quiet"
                              disabled={busy}
                              onClick={() =>
                                void action(async () => {
                                  await request('stop', { projectId, runId })
                                  setMessage('已请求停止，正在等待本次分析退出。')
                                  refresh((n) => n + 1)
                                })
                              }
                            >
                              停止当前任务
                            </button>
                          )}
                        </div>
                      </div>
                      {currentDetail.steps.length > 0 && (
                        <details className="conversation-chain" key={pathId}>
                          <summary>查看调用链（{currentDetail.steps.length} 个步骤）</summary>
                          <p>
                            <code>{publicAnalysisText(pathChain(currentDetail))}</code>
                          </p>
                        </details>
                      )}
                    </section>
                    <AnalysisStreamPanel
                      compact
                      key={runId + pathId}
                      projectId={projectId}
                      runId={runId}
                      chainId={pathId}
                      modelConfigId={activeModelId}
                      detail={currentDetail}
                      statistics={stats}
                      sourceStamp={selectedRun?.sourceStamp ?? ''}
                      rulesVersion={selectedRun?.rulesVersion ?? ''}
                      disabled={busy}
                      onUpdate={() => refresh((n) => n + 1)}
                    />
                  </div>
                  <ConversationSendCard
                    key={runId + pathId}
                    detail={currentDetail}
                    models={models?.models ?? []}
                    modelId={activeModelId}
                    boundModel={!!selectedRun?.modelConfigId}
                    busy={busy}
                    blocked={
                      !!readError ||
                      !stats ||
                      !!(stats.analyzing && currentDetail.status !== 'analyzing')
                    }
                    onModel={setModelId}
                    onConfigure={() => setModelSetup(true)}
                    onAction={action}
                    onChanged={() => refresh((n) => n + 1)}
                  />
                  {modelSetup && (
                    <section className="card">
                      <ModelsPage />
                      <button
                        onClick={() =>
                          void action(async () => {
                            const catalog = unwrap(await window.audit.getModelCatalog())
                            setModels(catalog)
                            setModelId(
                              catalog.selection.configId ?? catalog.models[0]?.configId ?? ''
                            )
                            setModelSetup(false)
                          })
                        }
                      >
                        返回发送卡
                      </button>
                    </section>
                  )}
                </div>
              )}
            </div>
          </>
        )
      ) : (
        <>
          {projectId && runId && (
            <RunReviewPanel
              key={'review:' + projectId + ':' + runId}
              projectId={projectId}
              runId={runId}
            />
          )}
          {projectId && runId && (
            <ManualRiskForm
              key={'manual:' + projectId + ':' + runId}
              projectId={projectId}
              runId={runId}
              disabled={busy || !!stats?.analyzing || selectedRun?.state === 'failed'}
              onSaved={(id) => {
                setPathId(id)
                setOffset(0)
                refresh((n) => n + 1)
              }}
            />
          )}
          {runState && (
            <p data-testid="audit-run-state">
              任务阶段：{runState.stage} · 状态：{runState.status} · 最近成功读取：{readAt}
            </p>
          )}
          {projectId && runId && (
            <RunControlPanel
              key={'control:' + projectId + ':' + runId}
              projectId={projectId}
              runId={runId}
              onChanged={() => refresh((n) => n + 1)}
            />
          )}
          {readError && (
            <p role="alert" data-testid="audit-read-error">
              当前数据库状态未确认：{readError}
              <br />
              下方仅为上次成功读取的快照，不能据此认定任务仍在运行或已完成。请检查服务与磁盘后刷新。
            </p>
          )}
          {stats && (
            <section className="audit-stats" aria-label="调用链统计" data-testid="audit-statistics">
              {(
                [
                  ['候选路径', stats.paths],
                  ['独立 Sink', stats.sinks],
                  ['风险路径', stats.dangerous],
                  ['已阻断路径', stats.safe],
                  ['未知路径', stats.unknown],
                  ['待分析', stats.pending],
                  ['分析中', stats.analyzing]
                ] as const
              ).map(([label, n]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{n}</strong>
                </div>
              ))}
              <p>统计来自 SQLite；未知或未完成路径不会计入安全，步骤数量不作为风险数量。</p>
            </section>
          )}
          <div className="audit-layout">
            <section className="card audit-list" aria-label="调用链列表">
              <h2>调用链列表</h2>
              {!listing?.paths.length ? (
                <p>
                  {selectedRun?.state === 'empty'
                    ? '本次支持范围内零命中；不代表整个项目安全。'
                    : '当前没有可展示的路径。'}
                </p>
              ) : (
                <>
                  <div className="audit-table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>路径 / 规则</th>
                          <th>调查状态</th>
                          <th>风险判断</th>
                          <th>覆盖情况</th>
                        </tr>
                      </thead>
                      <tbody>
                        {listing.paths.map((p) => (
                          <tr key={p.pathId} aria-selected={p.pathId === pathId}>
                            <td>
                              <button
                                aria-label={'查看调用链 ' + p.pathId}
                                onClick={() => selectPath(p.pathId)}
                              >
                                {p.pathId.slice(0, 15)}
                              </button>
                              <small>{p.ruleId}</small>
                            </td>
                            <td>
                              <span className={'audit-badge ' + p.status}>
                                {statusLabel[p.status]}
                              </span>
                            </td>
                            <td>{verdictLabel[p.verdict]}</td>
                            <td>
                              {p.truncated ? '部分覆盖 · ' + p.truncationReason : '已展开候选路径'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="audit-pager">
                    <button
                      disabled={offset === 0}
                      onClick={() => {
                        setOffset(Math.max(0, offset - 20))
                        selectPath('')
                      }}
                    >
                      上一页
                    </button>
                    <span>
                      {offset + 1}–{offset + listing.paths.length} / {listing.total}
                    </span>
                    <button
                      disabled={offset + 20 >= listing.total}
                      onClick={() => {
                        setOffset(offset + 20)
                        selectPath('')
                      }}
                    >
                      下一页
                    </button>
                  </div>
                </>
              )}
            </section>
            <section className="card audit-detail" aria-label="调用链简要详情">
              <h2>路径详情</h2>
              {detail ? (
                <>
                  <CallChainDetail
                    detail={detail}
                    tab={detailTab}
                    onTabChange={setDetailTab}
                    paths={listing?.paths ?? []}
                    onSelectPath={(selected) => {
                      selectPath(selected)
                      setDetailTab('path')
                    }}
                  >
                    <label>
                      本次分析模型
                      <select
                        aria-label="路径分析模型"
                        value={activeModelId}
                        disabled={busy || stats?.analyzing !== 0 || !!selectedRun?.modelConfigId}
                        onChange={(e) => setModelId(e.target.value)}
                      >
                        <option value="">请选择已保存配置</option>
                        {models?.models.map((m) => (
                          <option value={m.configId} key={m.configId}>
                            {m.name} · {m.modelId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="muted">
                      开始后将通过 Pi
                      受控工具读取源码并发送给所选模型，在预算内循环补证。分析待办队列会串行处理当前任务的
                      pending 路径；失败后停止，剩余待办保留。
                    </p>
                    <AnalysisStreamPanel
                      key={runId + ':' + detail.pathId}
                      projectId={projectId}
                      runId={runId}
                      chainId={detail.pathId}
                      modelConfigId={activeModelId}
                      detail={detail}
                      statistics={stats}
                      sourceStamp={selectedRun?.sourceStamp ?? ''}
                      rulesVersion={selectedRun?.rulesVersion ?? ''}
                      disabled={
                        busy ||
                        !!readError ||
                        !activeModelId ||
                        !canSend ||
                        !!stats?.analyzing ||
                        !['pending', 'failed', 'unresolved'].includes(detail.status)
                      }
                      onUpdate={() => refresh((n) => n + 1)}
                    />
                    {activeModelId && (
                      <SourceDisclosure
                        key={projectId + ':' + runId + ':' + activeModelId}
                        projectId={projectId}
                        runId={runId}
                        modelConfigId={activeModelId}
                        onChange={onDisclosureChange}
                      />
                    )}
                    <button
                      disabled={
                        busy ||
                        !!readError ||
                        !activeModelId ||
                        !canSend ||
                        !!stats?.analyzing ||
                        !stats?.pending
                      }
                      data-testid="start-pending-analysis"
                      onClick={() =>
                        void action(async () => {
                          await request('analyzePending', {
                            projectId,
                            runId,
                            modelConfigId: activeModelId,
                            maxPaths: 10
                          })
                          if (mounted.current) {
                            setMessage('后端正在串行处理待办路径，每次最多 10 条。')
                            refresh((n) => n + 1)
                          }
                        })
                      }
                    >
                      分析本任务待办路径（最多 10 条）
                    </button>
                  </CallChainDetail>
                </>
              ) : (
                <p>选择一条调用链查看函数顺序、源码位置和覆盖限制。</p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
