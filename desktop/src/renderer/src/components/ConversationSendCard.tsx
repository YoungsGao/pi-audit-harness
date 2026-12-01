import { PathReviewGuide } from './PathReviewGuide'
import { useEffect, useRef, useState } from 'react'
import type {
  DisclosureScope,
  SnapshotInfo,
  SourcePreview
} from '../../../shared/input-enhancements'
import type { PathDetail } from '../../../shared/scan-contracts'
import type { ModelRecord } from '../../../shared/metadata-contracts'
import { RunReviewPanel } from './RunReviewPanel'
import { publicAnalysisText } from '../../../shared/path-detail-view'

type FileChoice = 'path' | 'snapshot' | number[] | null

export function ConversationSendCard({
  detail,
  models,
  modelId,
  boundModel,
  busy,
  blocked,
  onModel,
  onConfigure,
  onAction,
  onChanged
}: {
  detail: PathDetail
  models: ModelRecord[]
  modelId: string
  boundModel: boolean
  busy: boolean
  blocked: boolean
  onModel: (id: string) => void
  onConfigure: () => void
  onAction: (work: () => Promise<void>) => Promise<void>
  onChanged: () => void
}): React.JSX.Element {
  const { projectId, runId, pathId } = detail
  const [snapshot, setSnapshot] = useState<SnapshotInfo | null>(null)
  const [choice, setChoice] = useState<FileChoice>(null)
  const [preview, setPreview] = useState<{
    scope: DisclosureScope
    previousKey: string
    indexes: number[]
    version: number
  } | null>(null)
  const [error, setError] = useState('')
  const [excerpt, setExcerpt] = useState<SourcePreview | null>(null)
  const readGeneration = useRef(0)
  async function previewFile(filePath: string): Promise<void> {
    const generation = ++readGeneration.current
    setExcerpt(null)
    const line = detail.steps.find((s) => s.edge.filePath === filePath)?.edge.callLine ?? 1
    try {
      const result = await window.audit.audit('sourcePreview', {
        projectId,
        runId,
        filePath,
        startLine: Math.max(1, line - 5)
      })
      if (generation !== readGeneration.current) return
      if (!result.ok) throw Error(result.error.message)
      setExcerpt(result.data as SourcePreview)
    } catch (e) {
      if (generation === readGeneration.current) setError(String(e))
    }
  }
  const [version, reload] = useState(0)
  const required = new Set(detail.steps.map((s) => s.edge.filePath))
  const pathFiles = new Set([...required, ...detail.steps.map((s) => s.edge.calledFilePath)])
  const pathIndexes =
    snapshot?.files.flatMap((f, i) => (pathFiles.has(f.filePath) ? [i] : [])) ?? []
  const pathIndexKey = pathIndexes.join(',')
  useEffect(() => {
    let live = true
    void window.audit
      .audit('snapshot', { projectId, runId })
      .then((result) => {
        if (!result.ok) throw Error(result.error.message)
        if (live) setSnapshot(result.data as SnapshotInfo)
      })
      .catch((e) => {
        if (live) setError(String(e))
      })
    return () => {
      live = false
    }
  }, [projectId, runId, version])
  useEffect(() => {
    let live = true
    if (!snapshot || !modelId) return
    const input = { projectId, runId, modelConfigId: modelId }
    async function read(): Promise<void> {
      const previous = await window.audit.audit('disclosure', input)
      if (!previous.ok) throw Error(previous.error.message)
      const initial = previous.data as DisclosureScope
      const indexes =
        choice === 'snapshot' || (choice === null && initial.authorized && !initial.fileIndexes)
          ? snapshot!.files.map((_, i) => i)
          : choice === 'path'
            ? pathIndexKey.split(',').filter(Boolean).map(Number)
            : (choice ?? initial.fileIndexes ?? pathIndexKey.split(',').filter(Boolean).map(Number))

      const result = await window.audit.audit('disclosure', { ...input, fileIndexes: indexes })
      if (!result.ok) throw Error(result.error.message)
      if (live) {
        setPreview({
          scope: result.data as DisclosureScope,
          previousKey: initial.scopeKey,
          indexes,
          version
        })
        setError('')
      }
    }
    void read().catch((e) => {
      if (live) setError(String(e))
    })
    return () => {
      live = false
    }
  }, [projectId, runId, modelId, snapshot, choice, pathIndexKey, version])
  const selected =
    choice === 'path'
      ? pathIndexes
      : choice === 'snapshot'
        ? (snapshot?.files.map((_, i) => i) ?? [])
        : (choice ?? preview?.indexes ?? pathIndexes)
  const selectedSet = new Set(selected)
  const preset =
    typeof choice === 'string'
      ? choice
      : choice !== null
        ? 'custom'
        : pathIndexes.length === selected.length && pathIndexes.every((i) => selectedSet.has(i))
          ? 'path'
          : selected.length === snapshot?.files.length
            ? 'snapshot'
            : 'custom'
  const presetLabel = { path: '路径涉及的文件', snapshot: '整个快照', custom: '手动选择' }[preset]
  const current =
    preview?.scope.configId === modelId &&
    preview.version === version &&
    preview.indexes.length === selected.length &&
    preview.indexes.every((i) => selectedSet.has(i))
      ? preview
      : null
  const missing =
    snapshot?.files.filter((f, i) => required.has(f.filePath) && !selectedSet.has(i)) ?? []
  const model = models.find((m) => m.configId === modelId)
  const missingKey = model?.credentialState === 'missing'
  const optionalFiles =
    snapshot?.files.filter(
      (f, i) => pathFiles.has(f.filePath) && !required.has(f.filePath) && !selectedSet.has(i)
    ) ?? []
  const running = detail.status === 'analyzing'
  const eligible = ['analyzing', 'failed', 'unresolved', 'pending'].includes(detail.status)
  if (!eligible) return <></>
  return (
    <section className="card conversation-send" aria-label="发送卡">
      <h2>{running ? '调整本次材料' : '发送给模型审查'}</h2>
      <p className="muted">
        {
          '确认接收模型和允许发送的源码文件。发送后，模型只按需读取这些文件中与路径相关的片段，过程会实时显示在上方。'
        }
      </p>
      <PathReviewGuide detail={detail} />
      <fieldset disabled={busy}>
        <label>
          接收模型
          <select
            aria-label="接收模型"
            disabled={boundModel}
            value={modelId}
            onChange={(e) => onModel(e.target.value)}
          >
            <option value="">选择模型配置</option>
            {models.map((m) => (
              <option key={m.configId} value={m.configId}>
                {m.name} · {m.modelId}
              </option>
            ))}
          </select>
        </label>
        {(!models.length || missingKey) && (
          <button onClick={onConfigure}>{missingKey ? '补充模型凭据' : '配置接收模型'}</button>
        )}
        {boundModel && <p className="muted">后续审查沿用本任务的接收模型。</p>}
        {current && (
          <p>
            接收服务 · {current.scope.baseUrl}
            {/openrouter/i.test(current.scope.baseUrl) && '（可能转发至上游供应商）'}
          </p>
        )}
        <details>
          <summary>允许发送的源码 · {selected.length} 个文件</summary>
          <div className="review-actions">
            <button
              type="button"
              disabled={!snapshot}
              aria-pressed={preset === 'path'}
              onClick={() => setChoice('path')}
            >
              选取路径涉及的文件
            </button>
            <button
              type="button"
              disabled={!snapshot}
              aria-pressed={preset === 'snapshot'}
              onClick={() => setChoice('snapshot')}
            >
              选取整个快照
            </button>
          </div>
          <p className="muted send-selection-status" role="status">
            {snapshot
              ? `当前选择：${presetLabel} · 已选 ${selected.length} / ${snapshot.files.length} 个文件`
              : '正在读取文件清单…'}
          </p>
          <div className="send-file-list">
            {snapshot?.files.map((f, i) => (
              <div key={f.filePath} className="send-file-row">
                <label>
                  <input
                    type="checkbox"
                    checked={selectedSet.has(i)}
                    onChange={(e) =>
                      setChoice(
                        e.target.checked ? [...selected, i] : selected.filter((n) => n !== i)
                      )
                    }
                  />
                  <span>{f.filePath}</span>
                  {required.has(f.filePath) && <small>路径步骤</small>}
                </label>
                <button
                  type="button"
                  onClick={() => void previewFile(f.filePath)}
                  aria-label={'预览 ' + f.filePath}
                >
                  预览
                </button>
              </div>
            ))}
          </div>
          {excerpt && (
            <section>
              <strong>
                {excerpt.filePath} · 第 {excerpt.startLine}–{excerpt.endLine} 行
              </strong>
              <pre>{publicAnalysisText(excerpt.text)}</pre>
              {excerpt.clipped && <p>片段较长，已截取开头。</p>}
            </section>
          )}
        </details>
        <p className="muted">
          随附路径与函数标识、规则、审查要求及本轮取证记录。模型按需读取选定文件中的片段。
        </p>
        <details>
          <summary>查看随附审查要求</summary>
          <RunReviewPanel projectId={projectId} runId={runId} />
        </details>
        {!!missing.length && (
          <p>
            当前路径还需要 {missing.map((f) => f.filePath).join('、')}
            。保存后可追加文件或审查其他路径。
          </p>
        )}
        {optionalFiles.length > 0 && (
          <p>
            未纳入的被调用函数文件 {optionalFiles.map((f) => f.filePath).join('、')}
            。使用现有材料继续时会保留证据缺口。
          </p>
        )}
        {running && (
          <p>
            应用修改时将停止当前尝试，在同一任务中以新范围重新开始本路径。已发出的材料无法撤回。
          </p>
        )}
        {error && (
          <p role="alert">
            {error} <button onClick={() => reload((n) => n + 1)}>重新读取</button>
          </p>
        )}
        <button
          className="button-primary"
          disabled={
            blocked ||
            !current ||
            (missingKey && !missing.length && !!selected.length) ||
            (running && current.scope.scopeKey === current.previousKey)
          }
          onClick={() =>
            void onAction(async () => {
              if (!current) return
              try {
                const result = await window.audit.audit(
                  missing.length || !selected.length ? 'authorize' : 'analyze',
                  {
                    projectId,
                    runId,
                    pathId,
                    modelConfigId: modelId,
                    fileIndexes: current.indexes,
                    scopeKey: current.scope.scopeKey,
                    previousScopeKey: current.previousKey
                  }
                )
                if (!result.ok) throw Error(result.error.message)
              } finally {
                reload((n) => n + 1)
                onChanged()
              }
            })
          }
        >
          {missing.length || !selected.length
            ? '保存范围并等待补充'
            : running
              ? '按新范围继续审查'
              : detail.status === 'pending'
                ? '发送并审查当前路径'
                : '发送并重新审查'}
        </button>
      </fieldset>
    </section>
  )
}
