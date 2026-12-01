import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { SourceTools, DuplicateChoice } from '../../../shared/source-contracts'
import type { ApiResult } from '../../../shared/service-protocol'

export type ImportKind = 'local' | 'git'

function value<T>(result: ApiResult<T>): T {
  if (!result.ok) throw new Error(result.error.message + '（' + result.error.code + '）')
  return result.data
}

export function SourceImportDialog({
  kind,
  onClose,
  onImported
}: {
  kind: ImportKind
  onClose: () => void
  onImported: (projectId: string) => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const pending = useRef(false)
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [duplicate, setDuplicate] = useState<DuplicateChoice>('reject')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tools, setTools] = useState<SourceTools | null>(null)
  const [toolError, setToolError] = useState('')
  const [check, setCheck] = useState(0)
  const local = kind === 'local'
  const suggestedName =
    location
      .trim()
      .split(/[\\/]+/)
      .filter(Boolean)
      .pop()
      ?.replace(/\.git$/i, '') ?? ''

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLInputElement>('#import-location')?.focus()
    return () => element.close()
  }, [])

  useEffect(() => {
    if (local && !check) return
    let live = true
    void window.audit
      .getSourceTools()
      .then((result) => {
        if (live) setTools(value(result))
      })
      .catch((e: unknown) => {
        if (live) setToolError(e instanceof Error ? e.message : '工具检测失败')
      })
    return () => {
      live = false
    }
  }, [local, check])

  function dismiss(): void {
    if (busy) return
    dialog.current?.close()
    onClose()
  }

  function recheck(): void {
    setTools(null)
    setToolError('')
    setCheck((n) => n + 1)
  }
  async function browse(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      const path = await window.audit.chooseSourceDirectory()
      if (path) {
        setLocation(path)
        setError('')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法打开文件夹选择器')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (pending.current) return
    const projectName = (name.trim() || suggestedName).slice(0, 200)
    if (!projectName) {
      setError('请填写项目名称。')
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = local
        ? await window.audit.importLocalSource({ projectName, path: location.trim(), duplicate })
        : await window.audit.importGithubSource({ projectName, gitUrl: location.trim(), duplicate })
      onImported(value(result).projectId)
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败，请重试。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="source-dialog card"
      aria-labelledby="import-heading"
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
    >
      <div className="dialog-heading">
        <h2 id="import-heading">{local ? '导入本地项目' : '导入 GitHub 仓库'}</h2>
        <button
          type="button"
          className="close-dialog"
          onClick={dismiss}
          disabled={busy}
          aria-label="关闭导入窗口"
        >
          ×
        </button>
      </div>
      <p className="muted">
        {local
          ? '选择包含 Java 源文件的项目文件夹。'
          : '使用 Git 将公开仓库下载到本机，再登记为源码项目。'}
      </p>
      <form onSubmit={submit}>
        <label htmlFor="import-location">{local ? '本地源码目录' : '公开 GitHub URL'}</label>
        <div className="location-field">
          <input
            id="import-location"
            aria-label={local ? '本地源码目录' : '公开 GitHub URL'}
            type={local ? 'text' : 'url'}
            value={location}
            required
            disabled={busy}
            placeholder={local ? '输入路径或选择文件夹' : 'https://github.com/owner/repository'}
            onChange={(e) => setLocation(e.target.value)}
          />
          {local && (
            <button type="button" disabled={busy} onClick={() => void browse()}>
              选择源码文件夹
            </button>
          )}
        </div>
        <label>
          项目名称 <small>选填</small>
          <input
            aria-label="源码项目名称"
            maxLength={200}
            value={name}
            disabled={busy}
            placeholder={suggestedName || '默认使用目录或仓库名称'}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!local && !tools && !toolError && <p role="status">正在检测 Git…</p>}
        {!local && (toolError || (tools && tools.git.state !== 'available')) && (
          <p role="alert">
            {toolError || '未检测到 Git。安装 Git 后可重试，也可以导入本地文件夹。'}
            <button type="button" onClick={recheck}>
              重新检测
            </button>
          </p>
        )}
        <details>
          <summary>导入选项与工具状态</summary>
          <p className="muted">
            登记指纹仅覆盖本次读取的 Java 文件。仓库说明和注释作为审计材料处理。
          </p>
          <label>
            重复来源处理
            <select
              aria-label="重复来源处理"
              disabled={busy}
              value={duplicate}
              onChange={(e) => setDuplicate(e.target.value as DuplicateChoice)}
            >
              <option value="reject">提示已有项目</option>
              <option value="open">打开已有项目</option>
              <option value="new">创建独立副本或记录</option>
            </select>
          </label>
          <button type="button" onClick={recheck} disabled={busy}>
            重新检测 Git 与 rg
          </button>
          {tools && (
            <p>
              Git · {tools.git.version || tools.git.state} / rg ·{' '}
              {tools.rg.version || tools.rg.state}
            </p>
          )}
          {local && toolError && <p role="alert">{toolError}</p>}
        </details>
        <p className="import-note" data-testid="security-boundary">
          仅读取 Java 源文件。导入不会运行项目代码或向模型发送源码。
        </p>
        {error && (
          <p role="alert" data-testid="source-status">
            {error}
          </p>
        )}
        <footer>
          <button type="button" onClick={dismiss} disabled={busy}>
            取消
          </button>
          <button
            className="button-primary"
            disabled={busy || (!local && tools?.git.state !== 'available')}
          >
            {busy ? '处理中…' : local ? '导入本地源码' : '下载公开 GitHub 仓库'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
