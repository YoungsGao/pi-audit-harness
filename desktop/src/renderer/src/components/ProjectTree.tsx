import { useEffect, useMemo, useState } from 'react'
import type { SourceCatalog } from '../../../shared/source-contracts'
import type { ScanCatalog, ScanRun } from '../../../shared/scan-contracts'
import { formatTime, runSummary, runTone } from '../audit-labels'

const VISIBLE_RUNS = 5
type RunsState = ScanRun[] | 'loading' | 'error'

export function FolderIcon({ open }: { open: boolean }): React.JSX.Element {
  return (
    <svg className="tree-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={
          open
            ? 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H7.5a2 2 0 0 0-1.9 1.4L3 19Zm0 12 2.6-7.6A2 2 0 0 1 7.5 10H22l-2.7 7.7a2 2 0 0 1-1.9 1.3Z'
            : 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'
        }
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ProjectTree({
  catalog,
  error,
  serviceReady,
  activeProjectId,
  activeRunId,
  revision,
  onOpenRun,
  onNewAudit,
  onImport
}: {
  catalog: SourceCatalog | null
  error: string
  serviceReady: boolean
  activeProjectId: string
  activeRunId: string
  revision: number
  onOpenRun: (projectId: string, runId: string) => void
  onNewAudit: (projectId: string) => void
  onImport: () => void
}): React.JSX.Element {
  const projects = catalog?.projects
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [showAll, setShowAll] = useState<Set<string>>(() => new Set())
  const [runs, setRuns] = useState<Record<string, RunsState>>({})
  const [tick, setTick] = useState(0)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())

  // Keep the project in use open; a project the user collapsed stays collapsed.
  const [lastActive, setLastActive] = useState('')
  const firstProject = projects?.[0]?.projectId ?? ''
  const focusProject = activeProjectId || firstProject
  if (focusProject && focusProject !== lastActive) {
    setLastActive(focusProject)
    if (!collapsed.has(focusProject) && !expanded.has(focusProject))
      setExpanded(new Set([...expanded, focusProject]))
  }

  const expandedKey = [...expanded].sort().join(',')
  const running = [...expanded].some((id) => {
    const list = runs[id]
    return Array.isArray(list) && list.some((run) => runTone(run) === 'running')
  })
  useEffect(() => {
    if (!serviceReady) return
    let live = true
    const ids = expandedKey ? expandedKey.split(',') : []
    for (const id of ids)
      void window.audit
        .audit('runs', { projectId: id })
        .then((result) => {
          if (!live) return
          if (!result.ok) throw new Error(result.error.message)
          setRuns((previous) => ({ ...previous, [id]: (result.data as ScanCatalog).runs }))
        })
        .catch(() => {
          if (live)
            setRuns((previous) => ({
              ...previous,
              [id]: Array.isArray(previous[id]) ? previous[id] : 'error'
            }))
        })
    return () => {
      live = false
    }
  }, [expandedKey, revision, serviceReady, tick])
  useEffect(() => {
    if (!serviceReady || !running) return
    const timer = setInterval(() => setTick((n) => n + 1), 4000)
    return () => clearInterval(timer)
  }, [running, serviceReady])

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase()
    return (projects ?? []).filter((p) => !text || p.projectName.toLowerCase().includes(text))
  }, [projects, query])

  function toggle(id: string): void {
    const next = new Set(expanded)
    const hidden = new Set(collapsed)
    if (next.has(id)) {
      next.delete(id)
      hidden.add(id)
    } else {
      next.add(id)
      hidden.delete(id)
      if (!runs[id]) setRuns((previous) => ({ ...previous, [id]: 'loading' }))
    }
    setExpanded(next)
    setCollapsed(hidden)
  }

  return (
    <section className="project-tree" aria-label="审计记录">
      <div className="tree-head">
        <span>审计记录</span>
        {projects && projects.length > 0 && <small>{projects.length} 个项目</small>}
      </div>
      {projects && projects.length > 4 && (
        <input
          className="tree-search"
          type="search"
          aria-label="搜索项目"
          placeholder="搜索项目"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {error && <p className="tree-empty">项目列表读取失败，可在“项目管理”中刷新。</p>}
      {projects && !projects.length && (
        <div className="tree-empty">
          <p>还没有登记源码项目。</p>
          <button type="button" onClick={onImport}>
            导入第一个项目
          </button>
        </div>
      )}
      <ul className="tree-projects">
        {visible.map((project) => {
          const open = expanded.has(project.projectId)
          const list = runs[project.projectId]
          const all = showAll.has(project.projectId)
          const items = Array.isArray(list) ? (all ? list : list.slice(0, VISIBLE_RUNS)) : []
          return (
            <li
              key={project.projectId}
              data-active={project.projectId === activeProjectId || undefined}
            >
              <div className="tree-project">
                <button
                  type="button"
                  className="tree-project-toggle"
                  aria-expanded={open}
                  title={project.projectName}
                  onClick={() => toggle(project.projectId)}
                >
                  <FolderIcon open={open} />
                  <span className="tree-label">{project.projectName}</span>
                  {Array.isArray(list) && <small className="tree-count">{list.length}</small>}
                </button>
                <button
                  type="button"
                  className="tree-add"
                  aria-label={`在 ${project.projectName} 中新建审查`}
                  title="新建审查"
                  onClick={() => onNewAudit(project.projectId)}
                >
                  +
                </button>
              </div>
              {open && (
                <ul className="tree-runs">
                  {list === 'loading' || list === undefined ? (
                    <li className="tree-hint">正在读取…</li>
                  ) : list === 'error' ? (
                    <li className="tree-hint">任务读取失败</li>
                  ) : !list.length ? (
                    <li className="tree-hint">
                      还没有审查任务
                      <button type="button" onClick={() => onNewAudit(project.projectId)}>
                        开始审查
                      </button>
                    </li>
                  ) : (
                    items.map((run) => (
                      <li key={run.runId}>
                        <button
                          type="button"
                          className="tree-run"
                          aria-current={run.runId === activeRunId ? 'true' : undefined}
                          onClick={() => onOpenRun(project.projectId, run.runId)}
                        >
                          <span
                            className="tree-run-dot"
                            data-tone={runTone(run)}
                            aria-hidden="true"
                          />
                          <span className="tree-run-text">
                            <span>审查 · {formatTime(run.createdAt)}</span>
                            <small>{runSummary(run)}</small>
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                  {Array.isArray(list) && list.length > VISIBLE_RUNS && (
                    <li>
                      <button
                        type="button"
                        className="tree-more"
                        onClick={() => {
                          const next = new Set(showAll)
                          if (all) next.delete(project.projectId)
                          else next.add(project.projectId)
                          setShowAll(next)
                        }}
                      >
                        {all ? '收起' : `显示更多（${list.length - VISIBLE_RUNS}）`}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
      {projects && projects.length > 0 && !visible.length && (
        <p className="tree-empty">没有名称包含“{query}”的项目。</p>
      )}
    </section>
  )
}
