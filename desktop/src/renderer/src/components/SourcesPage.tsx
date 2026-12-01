import { useState } from 'react'
import type { ServiceStatus } from '../../../shared/desktop-api'
import type { SourceCatalog, SourceOpened } from '../../../shared/source-contracts'
import { SourceImportDialog } from './SourceImportDialog'
import type { ImportKind } from './SourceImportDialog'
import { FolderIcon } from './ProjectTree'

type Props = {
  serviceStatus?: ServiceStatus['status']
  catalog: SourceCatalog | null
  refreshing: boolean
  catalogError: string
  importKind: ImportKind | null
  onImport: (kind: ImportKind) => void
  onClose: () => void
  onAudit: (projectId: string) => void
  onRefresh: () => void
}

export function SourcesPage({
  serviceStatus,
  catalog,
  refreshing,
  catalogError,
  importKind,
  onImport,
  onClose,
  onAudit,
  onRefresh
}: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [checking, setChecking] = useState('')
  const [opened, setOpened] = useState<SourceOpened | null>(null)
  const [error, setError] = useState('')
  const ready = serviceStatus === 'ready'
  const needle = query.trim().toLowerCase()
  const projects =
    catalog?.projects.filter((p) => p.projectName.toLowerCase().includes(needle)) ?? []

  async function verifyProject(id: string): Promise<void> {
    setChecking(id)
    setError('')
    setOpened(null)
    try {
      const result = await window.audit.openSourceProject(id)
      if (!result.ok) throw new Error(result.error.message)
      setOpened(result.data)
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取项目目录。')
    } finally {
      setChecking('')
    }
  }

  return (
    <div className="sources-page">
      <section className="source-welcome" aria-labelledby="source-title">
        <div className="welcome-copy">
          <h2 id="source-title">导入源码项目</h2>
          <p>从本地文件夹或公开 GitHub 仓库添加 Java 源码。</p>
          <div className="import-actions">
            <button type="button" disabled={!ready} onClick={() => onImport('local')}>
              <FolderIcon open={false} />
              本地文件夹
            </button>
            <button type="button" disabled={!ready} onClick={() => onImport('git')}>
              GitHub 仓库
            </button>
          </div>
        </div>
        <div className="source-art" aria-hidden="true">
          <div className="source-sheet rear" />
          <div className="source-sheet middle" />
          <div className="source-sheet front">
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </section>
      <section className="card project-library" aria-labelledby="library-title">
        <div className="library-heading">
          <h2 id="library-title">项目库 {catalog && <span>{catalog.total}</span>}</h2>
          <div className="library-tools">
            {!!catalog?.projects.length && (
              <input
                type="search"
                aria-label="搜索项目库"
                placeholder="搜索项目名称"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <button
              type="button"
              aria-label="刷新源码项目列表"
              title="刷新项目库"
              disabled={!ready || refreshing}
              onClick={onRefresh}
            >
              {refreshing ? '读取中…' : '刷新'}
            </button>
          </div>
        </div>
        {catalogError && <p role="alert">{catalogError}。可点击刷新重试。</p>}
        {!ready && (
          <p role="status">
            {serviceStatus === 'failed' || serviceStatus === 'stopped'
              ? '本地服务不可用，请查看客户端与存储状态。'
              : '正在连接本地服务…'}
          </p>
        )}
        {ready && !catalog && !catalogError && <p role="status">正在读取项目库…</p>}
        {catalog && projects.length === 0 && (
          <div className="library-empty">
            <span className="folder-tile">
              <FolderIcon open={true} />
            </span>
            <div>
              <strong>{catalog.projects.length ? '没有匹配的项目' : '还没有源码项目'}</strong>
              <p>
                {catalog.projects.length
                  ? '试试其他项目名称，或清除搜索查看全部。'
                  : '导入第一份源码后，可以在这里打开项目并继续审查。'}
              </p>
            </div>
            {needle && (
              <button type="button" onClick={() => setQuery('')}>
                清除搜索
              </button>
            )}
          </div>
        )}
        <ul className="source-project-list">
          {projects.map((p) => (
            <li key={p.projectId} className="source-project">
              <div className="project-row">
                <span className="folder-tile" aria-hidden="true">
                  <FolderIcon open={false} />
                </span>
                <div className="project-identity">
                  <strong>{p.projectName}</strong>
                  <p>
                    {p.sourceType === 'git' ? 'GitHub' : '本地目录'} · {p.fileCount} 个 Java 文件 ·{' '}
                    {new Date(p.registeredAt).toLocaleDateString('zh-CN')}
                  </p>
                </div>
                <button
                  type="button"
                  className="open-project"
                  disabled={!ready}
                  onClick={() => onAudit(p.projectId)}
                >
                  打开审计
                </button>
              </div>
              <details>
                <summary>技术信息</summary>
                <dl className="project-facts">
                  <dt>源码目录</dt>
                  <dd>{p.path}</dd>
                  <dt>项目编号</dt>
                  <dd>{p.projectId}</dd>
                  {p.commit && (
                    <>
                      <dt>提交版本</dt>
                      <dd>
                        {p.commit}
                        {p.dirty && '（含未提交修改）'}
                      </dd>
                    </>
                  )}
                  <dt>登记指纹</dt>
                  <dd>{p.sourceStamp}</dd>
                </dl>
                <button
                  type="button"
                  disabled={!ready || !!checking}
                  onClick={() => void verifyProject(p.projectId)}
                >
                  {checking === p.projectId ? '正在检查…' : '检查源码变更'}
                </button>
                {opened?.project.projectId === p.projectId && (
                  <aside aria-label="已打开源码项目" role="status">
                    <p>{opened.changed ? '源码相对登记版本有变化。' : '源码与登记版本一致。'}</p>
                    <p>当前指纹 · {opened.currentStamp}</p>
                  </aside>
                )}
              </details>
            </li>
          ))}
        </ul>
        {error && <p role="alert">{error}</p>}
        {catalog && catalog.total > catalog.projects.length && (
          <p className="muted">当前可搜索最近登记的 {catalog.projects.length} 个项目。</p>
        )}
      </section>
      {importKind && (
        <SourceImportDialog
          key={importKind}
          kind={importKind}
          onClose={onClose}
          onImported={onAudit}
        />
      )}
    </div>
  )
}
