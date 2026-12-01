import appIcon from './assets/app-icon.svg'
import { SourcesPage } from './components/SourcesPage'
import { AuditPage } from './components/AuditPage'
import type { AuditEntry } from './components/AuditPage'
import type { SourceCatalog } from '../../shared/source-contracts'
import type { ImportKind } from './components/SourceImportDialog'
import { ProjectTree } from './components/ProjectTree'
import { ReportsPage } from './components/ReportsPage'
import { ModelsPage } from './components/ModelsPage'
import { TemplatesPage } from './components/TemplatesPage'
import { McpPage } from './components/McpPage'
import { EvaluationsPage } from './components/EvaluationsPage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { MetadataCard } from './components/MetadataCard'
import { StorageCard } from './components/StorageCard'
import type { AppInfo, ServiceStatus } from '../../shared/desktop-api'

const pages = [
  {
    id: 'models',
    title: '模型配置',
    description: '添加要使用的大模型服务并选择默认模型；密钥保存在系统凭据管理器中。'
  },
  {
    id: 'projects',
    title: '项目管理',
    description: '管理源码项目，继续已有的审查。'
  },
  {
    id: 'analysis',
    title: '审计分析',
    description: '选择一条可能有风险的调用路径发送给模型，实时查看每一轮推理与取证过程。'
  },
  {
    id: 'templates',
    title: '审计模板',
    description: '编辑、预览或导入审计知识文档；创建任务时按版本选择。'
  },
  {
    id: 'reports',
    title: '审计报告',
    description: '汇总已保存的审查结果，补充人工结论，生成 HTML 或导出 JSON。'
  },
  {
    id: 'mcp',
    title: '扩展服务',
    description: '接入额外的分析工具（MCP），为模型补充证据来源；可导入配置并测试连接。'
  },
  {
    id: 'evaluations',
    title: '对照评测',
    description: '用固定样例、模型与预算对比不同工具组合的审计效果。'
  }
] as const

type PageId = (typeof pages)[number]['id']

const navigation: { label: string; items: PageId[] }[] = [
  { label: '工作空间', items: ['projects', 'analysis', 'reports'] },
  { label: '工具与设置', items: ['templates', 'models', 'mcp', 'evaluations'] }
]

function PageIcon({ page }: { page: PageId }): React.JSX.Element {
  const paths: Record<PageId, React.JSX.Element> = {
    evaluations: <path d="M4 20h16M7 16V9m5 7V4m5 12v-5" />,
    mcp: (
      <>
        <path d="M8 3v4m8-4v4M6 7h12v4a6 6 0 0 1-12 0ZM12 17v4" />
      </>
    ),
    templates: (
      <>
        <path d="M5 3h14v18H5ZM8 7h8M8 11h8M8 15h5" />
      </>
    ),
    models: (
      <>
        <path d="M4 7h16M4 17h16" />
        <circle cx="9" cy="7" r="3" />
        <circle cx="15" cy="17" r="3" />
      </>
    ),
    projects: <path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9H3Z" />,
    analysis: (
      <>
        <circle cx="5" cy="6" r="2" />
        <circle cx="19" cy="6" r="2" />
        <circle cx="12" cy="18" r="2" />
        <path d="m6 8 5 8m7-8-5 8M7 6h10" />
      </>
    ),
    reports: (
      <>
        <path d="M6 3h8l4 4v14H6ZM14 3v5h4M9 12h6M9 16h6" />
      </>
    )
  }
  return (
    <svg
      className="nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[page]}
    </svg>
  )
}

function describeApp(info: AppInfo): string {
  return `客户端通信正常：${info.name} ${info.version} / Electron ${info.electron} / Node ${info.node}`
}

function App(): React.JSX.Element {
  const [pageId, setPageId] = useState<PageId>('projects')
  // Each entry remounts the audit page so a picked task replaces the remembered one.
  const [auditEntry, setAuditEntry] = useState<AuditEntry & { nonce: number }>({
    projectId: '',
    nonce: 0
  })
  const [active, setActive] = useState({ projectId: '', runId: '' })
  const [treeRevision, setTreeRevision] = useState(0)
  const [checking, setChecking] = useState(false)
  const [bridgeMessage, setBridgeMessage] = useState('正在读取客户端信息…')
  const [service, setService] = useState<ServiceStatus | null>(null)
  const [catalog, setCatalog] = useState<SourceCatalog | null>(null)
  const [catalogRevision, setCatalogRevision] = useState(-1)
  const [catalogError, setCatalogError] = useState('')
  const [importKind, setImportKind] = useState<ImportKind | null>(null)
  const diagnostics = useRef<HTMLDetailsElement>(null)
  const ready = service?.status === 'ready'
  useEffect(() => {
    if (!ready) return
    let current = true
    void window.audit
      .listSources()
      .then((result) => {
        if (!current) return
        if (!result.ok) throw new Error(result.error.message)
        setCatalog(result.data)
        setCatalogError('')
      })
      .catch((error: unknown) => {
        if (current) setCatalogError(error instanceof Error ? error.message : '读取项目失败')
      })
      .finally(() => {
        if (current) setCatalogRevision(treeRevision)
      })
    return () => {
      current = false
    }
  }, [ready, treeRevision])

  function showImport(kind: ImportKind): void {
    setPageId('projects')
    setImportKind(kind)
  }

  const statusEvents = useRef(0)
  const workspace = useRef<HTMLElement>(null)
  const page = pages.find((item) => item.id === pageId)!
  const serviceLabel = service
    ? {
        starting: '本地服务启动中',
        ready: '本地服务就绪',
        failed: '本地服务异常',
        stopping: '本地服务停止中',
        stopped: '本地服务已停止'
      }[service.status]
    : '正在读取服务状态'

  useEffect(() => {
    workspace.current?.scrollTo({ top: 0 })
  }, [pageId, auditEntry.nonce])

  useEffect(() => {
    let active = true
    const unsubscribe = window.audit.onServiceStatus((status) => {
      statusEvents.current += 1
      if (active) setService(status)
    })
    const revision = statusEvents.current
    void window.audit
      .getServiceStatus()
      .then((status) => {
        if (active && statusEvents.current === revision) setService(status)
      })
      .catch((error: unknown) => {
        if (active)
          setBridgeMessage(
            `读取服务状态失败：${error instanceof Error ? error.message : String(error)}`
          )
      })
    void window.audit
      .getAppInfo()
      .then((info) => {
        if (active) setBridgeMessage(describeApp(info))
      })
      .catch((error: unknown) => {
        if (active)
          setBridgeMessage(
            `客户端通信失败：${error instanceof Error ? error.message : String(error)}`
          )
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  async function checkDesktopConnection(): Promise<void> {
    setChecking(true)
    const revision = statusEvents.current
    try {
      const [info, status] = await Promise.all([
        window.audit.getAppInfo(),
        window.audit.checkServiceHealth()
      ])
      setBridgeMessage(describeApp(info))
      if (statusEvents.current === revision) setService(status)
    } catch (error) {
      setBridgeMessage(`客户端通信失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setChecking(false)
    }
  }
  function openAudit(entry: AuditEntry): void {
    setImportKind(null)
    setAuditEntry((previous) => ({ ...entry, nonce: previous.nonce + 1 }))
    setPageId('analysis')
  }
  const onAuditSelection = useCallback((projectId: string, runId: string) => {
    if (projectId) setActive({ projectId, runId })
  }, [])
  const refreshProjectTree = useCallback(() => setTreeRevision((n) => n + 1), [])

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace-main">
        跳转到正文
      </a>
      <aside className="sidebar">
        <div className="brand-lockup">
          <img className="brand-mark" src={appIcon} width="36" height="36" alt="" />
          <div className="brand-copy">
            <div className="brand">pi-audit-harness</div>
            <p>源码审计工作台</p>
          </div>
        </div>
        <button
          type="button"
          className="sidebar-new"
          aria-label="新建审计"
          onClick={() => openAudit({ projectId: active.projectId, startNew: true })}
        >
          <svg className="nav-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 5v14M5 12h14"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          <span className="nav-label">新建审计</span>
        </button>
        <nav aria-label="主导航">
          {navigation.map((group) => (
            <div className="nav-group" role="group" aria-label={group.label} key={group.label}>
              <p className="nav-group-label" aria-hidden="true">
                {group.label}
              </p>
              {group.items.map((id) => {
                const item = pages.find((candidate) => candidate.id === id)!
                return (
                  <button
                    key={id}
                    type="button"
                    title={item.title}
                    aria-current={pageId === id ? 'page' : undefined}
                    onClick={() => {
                      if (pageId !== id && id === 'analysis') openAudit({ projectId: '' })
                      else setPageId(id)
                    }}
                  >
                    <PageIcon page={id} />
                    <span className="nav-label">{item.title}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <ProjectTree
          catalog={catalog}
          error={catalogError}
          serviceReady={service?.status === 'ready'}
          activeProjectId={pageId === 'analysis' ? active.projectId : ''}
          activeRunId={pageId === 'analysis' ? active.runId : ''}
          revision={treeRevision}
          onOpenRun={(projectId, runId) => {
            if (pageId === 'analysis' && active.runId === runId) return
            openAudit({ projectId, runId })
          }}
          onNewAudit={(projectId) => openAudit({ projectId, startNew: true })}
          onImport={() => showImport('local')}
        />
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-status"
            title={serviceLabel}
            aria-label={serviceLabel + '，查看运行状态'}
            onClick={() => {
              if (diagnostics.current) {
                diagnostics.current.open = true
                diagnostics.current.querySelector('summary')?.focus()
                diagnostics.current.scrollIntoView({ block: 'start' })
              }
            }}
          >
            <span className="status-dot" data-state={service?.status ?? 'loading'} />
            <span>{serviceLabel}</span>
          </button>
        </div>
      </aside>
      <main id="workspace-main" className="workspace-main" ref={workspace} tabIndex={-1}>
        <div className="workspace-content">
          <header className="workspace-header">
            <div>
              <h1>{page.title}</h1>
              <p>{page.description}</p>
            </div>
          </header>
          {pageId === 'evaluations' ? (
            <EvaluationsPage />
          ) : pageId === 'mcp' ? (
            <McpPage />
          ) : pageId === 'models' ? (
            <ModelsPage />
          ) : pageId === 'projects' ? (
            <>
              <SourcesPage
                serviceStatus={service?.status}
                catalog={catalog}
                refreshing={ready && catalogRevision !== treeRevision}
                catalogError={catalogError}
                importKind={importKind}
                onImport={showImport}
                onClose={() => setImportKind(null)}
                onRefresh={refreshProjectTree}
                onAudit={(id) => {
                  refreshProjectTree()
                  openAudit({ projectId: id })
                }}
              />
              <details className="project-metadata">
                <summary>项目元数据管理</summary>
                <MetadataCard />
              </details>
            </>
          ) : pageId === 'templates' ? (
            <TemplatesPage />
          ) : pageId === 'analysis' ? (
            <AuditPage
              key={auditEntry.nonce}
              entryProject={auditEntry.projectId}
              entryRun={auditEntry.runId}
              startNew={auditEntry.startNew}
              onProjects={() => showImport('local')}
              onSelectionChange={onAuditSelection}
              onRunsChanged={refreshProjectTree}
            />
          ) : (
            <ReportsPage onProjects={() => setPageId('projects')} />
          )}
          <details ref={diagnostics} className="workspace-diagnostics">
            <summary>客户端与存储状态</summary>
            <StorageCard />
            <section className="card runtime-card" aria-label="运行状态">
              <h2>运行状态</h2>
              <p role="status">服务状态：{service?.status ?? '读取中'}</p>
              {service?.pi && (
                <div>
                  <p>
                    Pi 状态：{service.pi.state} / 版本：{service.pi.sdkVersion}
                  </p>
                  <p>{service.pi.message}</p>
                  {service.pi.code && <p>Pi 错误码：{service.pi.code}</p>}
                </div>
              )}
              <p>{service?.message ?? '正在读取本地服务状态…'}</p>
              {service?.code && <p className="muted">错误码：{service.code}</p>}
              {service?.requestId && <p className="muted">请求编号：{service.requestId}</p>}
              <p className="muted" role="status">
                {bridgeMessage}
              </p>
              <button type="button" disabled={checking} onClick={checkDesktopConnection}>
                {checking ? '检查中…' : '检查客户端与服务'}
              </button>
            </section>
          </details>
        </div>
      </main>
    </div>
  )
}

export default App
