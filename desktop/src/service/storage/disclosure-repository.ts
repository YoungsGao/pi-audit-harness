import { createHash, randomUUID } from 'node:crypto'
import { ApiError } from '../../shared/api-error.ts'
import { disclosureCategories } from '../../shared/input-enhancements.ts'
import type { DisclosureScope } from '../../shared/input-enhancements'
import type { ModelConfig } from '../../shared/pi-contracts'
import type { LocalDatabase } from './database'
import { SnapshotRepository } from './snapshot-repository.ts'
import { TemplateRepository } from './template-repository.ts'

export class DisclosureRepository {
  private readonly db: LocalDatabase
  constructor(db: LocalDatabase) {
    this.db = db
  }

  preview(
    projectId: string,
    runId: string,
    configId: string,
    selection?: unknown
  ): DisclosureScope {
    const snapshot = new SnapshotRepository(this.db).info(projectId, runId)
    const model = this.db.get(
      'SELECT id,revision,base_url,model_id FROM model_configs WHERE id=?',
      configId
    )
    if (!model) throw new ApiError('MODEL_CONFIG_NOT_FOUND', '请选择已保存的模型配置', 404)
    const active = this.db.get(
      'SELECT r.active_scope_key, g.scope_json FROM audit_runs r LEFT JOIN disclosure_grants g ON g.scope_key=r.active_scope_key WHERE r.id=? AND r.project_id=?',
      runId,
      projectId
    )
    const saved: DisclosureScope | undefined = active?.scope_json
      ? JSON.parse(String(active.scope_json))
      : undefined
    const indexes = selection === undefined ? saved?.fileIndexes : selection
    let files = snapshot.files
    let fileIndexes: number[] | undefined
    if (indexes !== undefined) {
      if (
        !Array.isArray(indexes) ||
        indexes.length > files.length ||
        !indexes.every((i) => Number.isInteger(i) && i >= 0 && i < files.length) ||
        new Set(indexes).size !== indexes.length
      )
        throw new ApiError('DISCLOSURE_INVALID_FILES', '请从固定快照中选择一个或多个文件', 400)
      if (indexes.length < files.length) {
        fileIndexes = [...indexes].sort((a, b) => a - b)
        files = fileIndexes.map((i) => snapshot.files[i])
      }
    }
    const scope = {
      projectId,
      snapshotId: snapshot.snapshotId,
      reviewContextHash: new TemplateRepository(this.db).run(projectId, runId).contextHash,
      configId,
      revision: Number(model.revision),
      baseUrl: String(model.base_url),
      modelId: String(model.model_id),
      ...(fileIndexes ? { fileIndexes } : {}),
      fileCount: files.length,
      totalBytes: files.reduce((n, f) => n + f.size, 0),
      categories: fileIndexes
        ? ['选定 Java 文件中的源码片段', ...disclosureCategories.slice(1)]
        : [...disclosureCategories]
    }
    const scopeKey = createHash('sha256').update(JSON.stringify(scope)).digest('hex')
    return {
      ...scope,
      runId,
      scopeKey,
      authorized:
        (!active?.active_scope_key || active.active_scope_key === scopeKey) &&
        !!this.db.get('SELECT scope_key FROM disclosure_grants WHERE scope_key=?', scopeKey)
    }
  }
  confirm(
    projectId: string,
    runId: string,
    configId: string,
    expectedScopeKey: string,
    selection?: unknown
  ): DisclosureScope {
    const scope = this.preview(projectId, runId, configId, selection)
    if (scope.scopeKey !== expectedScopeKey)
      throw new ApiError(
        'DISCLOSURE_SCOPE_CHANGED',
        '发送范围或模型配置已变化，请重新查看并确认',
        409
      )
    this.db.transaction((tx) => {
      const run = tx.get(
        'SELECT control_state, model_config_id FROM audit_runs WHERE id=? AND project_id=?',
        runId,
        projectId
      )
      if (run?.model_config_id && run.model_config_id !== configId)
        throw new ApiError('ANALYSIS_MODEL_CONFLICT', '此任务已绑定另一模型', 409)
      if (
        !scope.authorized &&
        ['running', 'stop_requested', 'waiting_external'].includes(String(run?.control_state))
      )
        throw new ApiError('ANALYSIS_BUSY', '请等待在途分析停止后再更改材料范围', 409)
      tx.run(
        'INSERT OR IGNORE INTO disclosure_grants VALUES (?,?,?,?,?)',
        scope.scopeKey,
        projectId,
        scope.snapshotId,
        JSON.stringify(scope),
        new Date().toISOString()
      )
      tx.run(
        'UPDATE audit_runs SET active_scope_key=? WHERE id=? AND project_id=?',
        scope.scopeKey,
        runId,
        projectId
      )
    })
    return { ...scope, authorized: true }
  }
  require(projectId: string, runId: string, configId: string): DisclosureScope {
    const scope = this.preview(projectId, runId, configId)
    if (!scope.authorized)
      throw new ApiError(
        'SOURCE_DISCLOSURE_REQUIRED',
        '请先查看并确认此项目快照向目标服务及模型发送的内容范围',
        409
      )
    return scope
  }
  beforeSend(
    scope: DisclosureScope,
    pathId: string,
    attempt: number,
    model: Readonly<ModelConfig>
  ): string {
    if (
      model.id !== scope.configId ||
      model.revision !== scope.revision ||
      model.baseUrl !== scope.baseUrl ||
      model.modelId !== scope.modelId ||
      !this.db.get(
        'SELECT 1 FROM audit_runs r JOIN disclosure_grants g ON g.scope_key=? WHERE r.id=? AND r.project_id=? AND (r.active_scope_key IS NULL OR r.active_scope_key=g.scope_key)',
        scope.scopeKey,
        scope.runId,
        scope.projectId
      )
    )
      throw new ApiError(
        'DISCLOSURE_SCOPE_CHANGED',
        '实际调用配置超出已确认范围，停止发送并重新确认',
        409
      )
    const id = randomUUID()
    this.db.run(
      `INSERT INTO model_requests
      (request_id,project_id,run_id,path_id,attempt,scope_key,config_id,revision,base_url,model_id,started_at,state)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'authorized')`,
      id,
      scope.projectId,
      scope.runId,
      pathId,
      attempt,
      scope.scopeKey,
      model.id,
      model.revision,
      model.baseUrl,
      model.modelId,
      new Date().toISOString()
    )
    return id
  }
  observed(id: string, modelId: string): void {
    if (modelId.length > 0 && modelId.length <= 200)
      this.db.run('UPDATE model_requests SET observed_model_id=? WHERE request_id=?', modelId, id)
  }
}
