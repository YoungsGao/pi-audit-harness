import { ApiError } from '../../shared/api-error.ts'
import type { ScanRun, ScanSummary, ScanStatistics, Verdict } from '../../shared/scan-contracts'
import type { LocalDatabase, SqlSession } from './database.ts'
import { AnalysisEventRepository, appendEvent } from './analysis-events.ts'
import type { RunState } from '../../shared/agent-contracts'
import { createStreamSession, StreamRepository } from './stream-events.ts'
import { DisclosureRepository } from './disclosure-repository.ts'
import { TemplateRepository } from './template-repository.ts'
import { RunRecoveryStore } from '../chains/recovery.ts'

export interface ReviewResult {
  verdict: Verdict | 'invalid'
  summary: string
  steps: ({
    stepIndex: number
    dangerous: number | null
    reason: string
    quotes: string[]
  } & Partial<import('../../shared/taint-contracts').TaintReview>)[]
}
export class ScanRepository {
  readonly recovery: RunRecoveryStore
  readonly templates: TemplateRepository
  readonly disclosure: import('./disclosure-repository.ts').DisclosureRepository
  private readonly db: LocalDatabase
  readonly events: AnalysisEventRepository
  readonly streams: StreamRepository
  constructor(db: LocalDatabase) {
    this.db = db
    this.recovery = new RunRecoveryStore(db)
    this.templates = new TemplateRepository(db)
    this.disclosure = new DisclosureRepository(db)
    this.events = new AnalysisEventRepository(db)
    this.streams = new StreamRepository(db)
  }
  begin(
    projectId: string,
    runId: string,
    sourceStamp: string,
    rulesVersion: string,
    templateRefs: unknown = [],
    projectReviewRevision?: unknown,
    taskFocus?: unknown
  ): void {
    const now = new Date().toISOString()
    this.db.transaction((tx) => {
      tx.run(
        "INSERT INTO audit_runs (id,project_id,status,source_stamp,rules_version,created_at,updated_at) VALUES (?,?,'queued',?,?,?,?)",
        runId,
        projectId,
        sourceStamp,
        rulesVersion,
        now,
        now
      )
      this.templates.freeze(tx, projectId, runId, templateRefs, projectReviewRevision, taskFocus)
      tx.run(
        "UPDATE audit_runs SET stage='scanning',scan_state='scanning',scan_started_at=?,started_at=? WHERE id=?",
        now,
        now,
        runId
      )
      appendEvent(tx, projectId, runId, null, {
        type: 'process',
        status: 'scanning',
        summary: '开始源码预处理'
      })
    })
  }
  finish(tx: SqlSession, runId: string, summary: ScanSummary): void {
    tx.run(
      'UPDATE audit_runs SET scan_state=?,candidate_count=?,unresolved_calls=?,scan_truncated=?,warnings_json=?,scan_finished_at=? WHERE id=?',
      summary.state,
      summary.candidateCount,
      summary.unresolvedCalls,
      Number(summary.truncated),
      JSON.stringify(summary.warnings),
      new Date().toISOString(),
      runId
    )
    tx.run(
      "UPDATE audit_runs SET stage='prepared',finished_at=NULL,error_code=NULL WHERE id=?",
      runId
    )
    const run = tx.get('SELECT project_id FROM audit_runs WHERE id=?', runId)!
    if (summary.state === 'empty')
      tx.run(
        "UPDATE audit_runs SET status='completed',stage='completed',finished_at=? WHERE id=?",
        new Date().toISOString(),
        runId
      )
    appendEvent(tx, String(run.project_id), runId, null, {
      type: 'process',
      status: summary.state,
      summary: '预处理结果已提交',
      payload: summary
    })
  }
  fail(runId: string, code: string): void {
    this.db.transaction((tx) => {
      tx.run(
        "UPDATE audit_runs SET scan_state='failed',scan_error_code=?,scan_finished_at=? WHERE id=?",
        code,
        new Date().toISOString(),
        runId
      )
      tx.run(
        "UPDATE audit_runs SET status='failed',stage='failed',error_code=?,finished_at=?,updated_at=? WHERE id=?",
        code,
        new Date().toISOString(),
        new Date().toISOString(),
        runId
      )
      const run = tx.get('SELECT project_id FROM audit_runs WHERE id=?', runId)!
      appendEvent(tx, String(run.project_id), runId, null, {
        type: 'result',
        status: 'scan_failed',
        summary: '预处理失败',
        payload: { errorCode: code }
      })
    })
  }
  runs(projectId: string): { projectId: string; runs: ScanRun[] } {
    return {
      projectId,
      runs: this.db
        .all(
          `SELECT r.id,r.source_stamp,r.rules_version,r.scan_state AS state,r.candidate_count,r.unresolved_calls,r.scan_truncated AS truncated,r.warnings_json,
      COALESCE(r.error_code,r.scan_error_code) AS error_code,r.created_at,r.status,r.model_config_id,
      COALESCE(c.total,0) AS path_total,COALESCE(c.dangerous,0) AS path_dangerous,
      COALESCE(c.pending,0) AS path_pending,COALESCE(c.analyzing,0) AS path_analyzing
      FROM audit_runs r LEFT JOIN (
        SELECT run_id,count(*) AS total,sum(verdict='dangerous') AS dangerous,
        sum(status='pending') AS pending,sum(status='analyzing') AS analyzing
        FROM call_paths WHERE project_id=? GROUP BY run_id
      ) c ON c.run_id=r.id
      WHERE r.project_id=? ORDER BY r.created_at DESC,r.id DESC LIMIT 50`,
          projectId,
          projectId
        )
        .map((row) => ({
          projectId,
          runId: String(row.id),
          sourceStamp: String(row.source_stamp),
          rulesVersion: String(row.rules_version),
          state: (row.state ?? 'partial') as ScanRun['state'],
          candidateCount: Number(row.candidate_count ?? 0),
          unresolvedCalls: Number(row.unresolved_calls ?? 0),
          truncated: row.truncated === 1,
          warnings: row.warnings_json
            ? JSON.parse(String(row.warnings_json))
            : [{ code: 'LEGACY_RUN', filePath: null, message: '旧任务没有预处理覆盖记录。' }],
          errorCode:
            row.error_code === null || row.error_code === undefined ? null : String(row.error_code),
          createdAt: String(row.created_at),
          analysisStatus: String(row.status),
          modelConfigId: row.model_config_id === null ? null : String(row.model_config_id),
          paths: {
            total: Number(row.path_total),
            dangerous: Number(row.path_dangerous),
            pending: Number(row.path_pending),
            analyzing: Number(row.path_analyzing)
          }
        }))
    }
  }
  statistics(projectId: string, runId: string): ScanStatistics {
    if (!this.db.get('SELECT id FROM audit_runs WHERE id=? AND project_id=?', runId, projectId))
      throw new ApiError('CHAIN_NOT_FOUND', '调用链任务不存在', 404)
    const row = this.db.get(
      `SELECT count(*) AS paths,count(DISTINCT sink_edge_id) AS sinks,
      COALESCE(sum(verdict='dangerous'),0) AS dangerous,COALESCE(sum(verdict='safe'),0) AS safe,COALESCE(sum(verdict='unknown'),0) AS unknown,
      COALESCE(sum(status='pending'),0) AS pending,COALESCE(sum(status='analyzing'),0) AS analyzing,COALESCE(sum(status='completed'),0) AS completed,
      COALESCE(sum(status='failed'),0) AS failed,COALESCE(sum(status='unresolved'),0) AS unresolved,COALESCE(sum(status='invalid'),0) AS invalid
      FROM call_paths WHERE project_id=? AND run_id=?`,
      projectId,
      runId
    )!
    return {
      ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)])),
      edges: Number(
        this.db.get(
          'SELECT count(*) AS n FROM call_edges WHERE project_id=? AND run_id=?',
          projectId,
          runId
        )?.n
      )
    } as ScanStatistics
  }
  claim(
    projectId: string,
    runId: string,
    pathId: string,
    modelId: string,
    onClaim?: (pathId: string, attempt: number) => void
  ): number {
    return this.claimWork(projectId, runId, pathId, modelId, onClaim)!.attempt
  }
  private claimWork(
    projectId: string,
    runId: string,
    requestedPath: string | null,
    modelId: string,
    onClaim?: (pathId: string, attempt: number) => void
  ): { pathId: string; attempt: number } | null {
    return this.db.transaction((tx) => {
      const selected = requestedPath
        ? { path_id: requestedPath }
        : tx.get(
            "SELECT path_id FROM call_paths WHERE project_id=? AND run_id=? AND status='pending' ORDER BY created_at,path_id LIMIT 1",
            projectId,
            runId
          )
      if (!selected) return null
      const pathId = String(selected.path_id)
      const path = tx.get(
        'SELECT status FROM call_paths WHERE project_id=? AND run_id=? AND path_id=?',
        projectId,
        runId,
        pathId
      )
      if (!path) throw new ApiError('CHAIN_NOT_FOUND', '调用路径不存在', 404)
      if (
        !(requestedPath ? ['pending', 'failed', 'unresolved'] : ['pending']).includes(
          String(path.status)
        )
      )
        throw new ApiError('ANALYSIS_CONFLICT', '路径已领取或已结束，请刷新状态', 409)
      if (!tx.get('SELECT id FROM model_configs WHERE id=?', modelId))
        throw new ApiError('MODEL_CONFIG_NOT_FOUND', '请选择已保存的模型配置', 404)
      const run = tx.get('SELECT model_config_id FROM audit_runs WHERE id=?', runId)!
      if (run.model_config_id && run.model_config_id !== modelId)
        throw new ApiError(
          'ANALYSIS_MODEL_CONFLICT',
          '任务已绑定其他模型，请新建任务或使用原模型',
          409
        )
      const attempt =
        Number(
          tx.get(
            'SELECT max(attempt_id) AS attempt FROM analysis_sessions WHERE chain_id=?',
            pathId
          )?.attempt ?? 0
        ) + 1
      const now = new Date().toISOString()
      tx.run(
        "UPDATE call_paths SET status='analyzing',verdict='unknown',dangerous=NULL,result_summary='',updated_at=? WHERE path_id=?",
        now,
        pathId
      )
      tx.run(
        "UPDATE path_steps SET dangerous=NULL,taint_in_json='[]',taint_out_json='[]',evidence_json='[]',defense_summary='',propagation_json='{}' WHERE path_id=?",
        pathId
      )
      tx.run(
        "UPDATE audit_runs SET status='running',stage='analyzing',finished_at=NULL,error_code=NULL,model_config_id=?,updated_at=? WHERE id=?",
        modelId,
        now,
        runId
      )
      createStreamSession(tx, projectId, runId, pathId, attempt, modelId)
      onClaim?.(pathId, attempt)
      appendEvent(tx, projectId, runId, pathId, {
        type: 'process',
        status: 'analyzing',
        summary: '原子领取路径',
        payload: { attempt, modelConfigId: modelId }
      })
      return { pathId, attempt }
    })
  }
  complete(
    pathId: string,
    attempt: number,
    result: ReviewResult,
    evidence: {
      filePath: string
      startLine: number
      endLine: number
      text: string
      ranges?: { filePath: string; startLine: number; endLine: number; text: string }[]
    }[],
    uncertain: boolean
  ): void {
    this.db.transaction((tx) => {
      const current = tx.get(
        "SELECT run_id FROM analysis_sessions WHERE chain_id=? AND attempt_id=? AND state IN ('queue','analyze')",
        pathId,
        attempt
      )
      if (!current) throw new ApiError('ANALYSIS_STALE', '旧分析尝试不能覆盖当前路径', 409)
      const guard = tx.get('SELECT state,attempt FROM path_recovery WHERE path_id=?', pathId)
      const control = tx.get(
        'SELECT control_state AS state FROM audit_runs WHERE id=?',
        current.run_id
      )
      if (
        ['stop_requested', 'waiting_external', 'stopped', 'interrupted'].includes(
          String(control?.state)
        ) ||
        (guard && (guard.attempt !== attempt || guard.state !== 'running'))
      )
        throw new ApiError('RUN_USER_STOP', '停止屏障或新执行已阻止旧结果提交', 409)
      const verdict =
        result.verdict === 'invalid' || (uncertain && result.verdict === 'safe')
          ? 'unknown'
          : result.verdict
      const now = new Date().toISOString()
      tx.run(
        'UPDATE call_paths SET status=?,verdict=?,dangerous=?,result_summary=?,updated_at=? WHERE path_id=?',
        result.verdict === 'invalid'
          ? 'invalid'
          : verdict === 'unknown'
            ? 'unresolved'
            : 'completed',
        verdict,
        verdict === 'unknown' ? null : Number(verdict === 'dangerous'),
        result.summary + (uncertain ? '\n路径存在未覆盖部分，保留覆盖限制。' : ''),
        now,
        pathId
      )
      for (const step of result.steps)
        tx.run(
          'UPDATE path_steps SET dangerous=?,evidence_json=?,defense_summary=?,taint_in_json=?,taint_out_json=?,propagation_json=? WHERE path_id=? AND step_index=?',
          result.verdict === 'invalid' ? null : step.dangerous,
          JSON.stringify(
            step.quotes.map((quote) => {
              const source = evidence[step.stepIndex]
              const range = source.ranges?.find((r) => r.text.includes(quote)) ?? source
              return {
                filePath: range.filePath,
                startLine: range.startLine,
                endLine: range.endLine,
                quote
              }
            })
          ),
          step.dangerous === 0 ? step.reason : '',
          JSON.stringify(step.taintIn ?? []),
          JSON.stringify(step.taintOut ?? []),
          JSON.stringify(step.checks ?? {}),
          pathId,
          step.stepIndex
        )
      tx.run(
        "UPDATE path_recovery SET state='completed',updated_at=? WHERE path_id=? AND attempt=?",
        now,
        pathId,
        attempt
      )
      this.refreshRun(tx, String(current.run_id))
      const project = tx.get('SELECT project_id FROM audit_runs WHERE id=?', current.run_id)!
      appendEvent(tx, String(project.project_id), String(current.run_id), pathId, {
        type: 'result',
        status:
          result.verdict === 'invalid'
            ? 'invalid'
            : verdict === 'unknown'
              ? 'unresolved'
              : 'completed',
        summary: result.summary,
        payload: {
          attempt,
          verdict,
          dangerous: verdict === 'unknown' ? null : Number(verdict === 'dangerous'),
          statistics: this.statistics(String(project.project_id), String(current.run_id))
        }
      })
    })
  }
  analysisFailed(pathId: string, attempt: number, code: string): void {
    this.db.transaction((tx) => {
      const current = tx.get(
        "SELECT run_id FROM analysis_sessions WHERE chain_id=? AND attempt_id=? AND state IN ('queue','analyze')",
        pathId,
        attempt
      )
      if (!current) return
      const control = tx.get(
        'SELECT control_state AS state FROM audit_runs WHERE id=?',
        current.run_id
      )
      const interrupted = code === 'RUN_INTERRUPTED'
      const userStop =
        code === 'RUN_USER_STOP' ||
        ['stop_requested', 'waiting_external', 'stopped'].includes(String(control?.state))
      const finalCode = userStop ? 'RUN_USER_STOP' : interrupted ? 'ANALYSIS_INTERRUPTED' : code
      tx.run(
        'UPDATE analysis_sessions SET error_code=?,finished_at=? WHERE chain_id=? AND attempt_id=?',
        finalCode,
        new Date().toISOString(),
        pathId,
        attempt
      )
      tx.run(
        "UPDATE call_paths SET status=?,verdict='unknown',dangerous=NULL,result_summary=?,updated_at=? WHERE path_id=?",
        userStop ||
          interrupted ||
          /AGENT_(?:NO_PROGRESS|ROUND_LIMIT|TOOL_LIMIT|REQUEST_LIMIT|EVIDENCE_LIMIT)/.test(code)
          ? 'unresolved'
          : 'failed',
        '分析未完成：' + finalCode,
        new Date().toISOString(),
        pathId
      )
      tx.run(
        'UPDATE path_recovery SET state=?,updated_at=? WHERE path_id=? AND attempt=?',
        userStop ? 'stopped' : interrupted ? 'interrupted' : 'failed',
        new Date().toISOString(),
        pathId,
        attempt
      )
      tx.run(
        "UPDATE model_requests SET state='uncertain',finished_at=? WHERE path_id=? AND state='started'",
        new Date().toISOString(),
        pathId
      )
      this.refreshRun(tx, String(current.run_id))
      const run = tx.get('SELECT project_id FROM audit_runs WHERE id=?', current.run_id)!
      tx.run(
        "UPDATE audit_runs SET status='failed',stage='failed',error_code=?,finished_at=? WHERE id=?",
        finalCode,
        new Date().toISOString(),
        current.run_id
      )
      if (userStop || interrupted)
        tx.run(
          'UPDATE audit_runs SET status=?,stage=? WHERE id=?',
          userStop ? 'cancelled' : 'failed',
          'interrupted',
          current.run_id
        )
      appendEvent(tx, String(run.project_id), String(current.run_id), pathId, {
        type: 'result',
        status: userStop ? 'stopped' : interrupted ? 'interrupted' : 'failed',
        summary: userStop
          ? '用户停止，未提交路径保留未知'
          : interrupted
            ? '执行中断，可核对检查点恢复'
            : '路径分析失败',
        payload: {
          attempt,
          errorCode: finalCode,
          statistics: this.statistics(String(run.project_id), String(current.run_id))
        }
      })
    })
  }
  private refreshRun(tx: SqlSession, runId: string): void {
    const row = tx.get(
      "SELECT sum(status='analyzing') AS active,sum(status='pending') AS pending,sum(status='failed') AS failed FROM call_paths WHERE run_id=?",
      runId
    )!
    tx.run(
      'UPDATE audit_runs SET status=?,stage=?,finished_at=?,updated_at=? WHERE id=?',
      row.active ? 'running' : row.pending ? 'queued' : row.failed ? 'failed' : 'completed',
      row.active ? 'analyzing' : row.pending ? 'prepared' : row.failed ? 'failed' : 'completed',
      row.active || row.pending ? null : new Date().toISOString(),
      new Date().toISOString(),
      runId
    )
  }
  recover(): void {
    this.db.transaction((tx) => {
      for (const scan of tx.all(
        "SELECT id AS run_id,project_id FROM audit_runs WHERE scan_state='scanning'"
      )) {
        tx.run(
          "UPDATE audit_runs SET status='failed',stage='interrupted',error_code='SCAN_INTERRUPTED',finished_at=? WHERE id=?",
          new Date().toISOString(),
          scan.run_id
        )
        appendEvent(tx, String(scan.project_id), String(scan.run_id), null, {
          type: 'result',
          status: 'interrupted',
          summary: '预处理随服务中断',
          payload: { errorCode: 'SCAN_INTERRUPTED' }
        })
      }
      tx.run(
        "UPDATE audit_runs SET scan_state='failed',scan_error_code='SCAN_INTERRUPTED',scan_finished_at=? WHERE scan_state='scanning'",
        new Date().toISOString()
      )
      const attempts = tx.all(
        "SELECT chain_id AS path_id,run_id,project_id FROM analysis_sessions WHERE state IN ('queue','analyze')"
      )
      for (const row of attempts)
        tx.run(
          "UPDATE call_paths SET status='unresolved',verdict='unknown',dangerous=NULL,result_summary='上次分析随服务中断，请明确重试。',updated_at=? WHERE path_id=?",
          new Date().toISOString(),
          row.path_id
        )
      tx.run(
        "UPDATE analysis_sessions SET error_code='ANALYSIS_INTERRUPTED',finished_at=? WHERE state IN ('queue','analyze')",
        new Date().toISOString()
      )
      for (const row of attempts) {
        this.refreshRun(tx, String(row.run_id))
        tx.run(
          "UPDATE audit_runs SET status='failed',stage='interrupted',error_code='ANALYSIS_INTERRUPTED',finished_at=? WHERE id=?",
          new Date().toISOString(),
          row.run_id
        )
        appendEvent(tx, String(row.project_id), String(row.run_id), String(row.path_id), {
          type: 'result',
          status: 'interrupted',
          summary: '服务中断，需用户手动重试',
          payload: { errorCode: 'ANALYSIS_INTERRUPTED' }
        })
      }
    })
    this.recovery.recover()
  }
  claimNext(
    projectId: string,
    runId: string,
    modelId: string,
    onClaim?: (pathId: string, attempt: number) => void
  ): { pathId: string; attempt: number } | null {
    this.state(projectId, runId)
    return this.claimWork(projectId, runId, null, modelId, onClaim)
  }
  state(projectId: string, runId: string): RunState {
    const row = this.db.get(
      'SELECT id,stage,status,source_stamp,rules_version,model_config_id,started_at,finished_at,error_code FROM audit_runs WHERE id=? AND project_id=?',
      runId,
      projectId
    )
    if (!row) throw new ApiError('CHAIN_NOT_FOUND', '任务不存在', 404)
    return {
      projectId,
      runId,
      stage: String(row.stage),
      status: String(row.status),
      sourceStamp: String(row.source_stamp),
      rulesVersion: String(row.rules_version),
      modelConfigId: row.model_config_id === null ? null : String(row.model_config_id),
      startedAt: row.started_at === null ? null : String(row.started_at),
      finishedAt: row.finished_at === null ? null : String(row.finished_at),
      errorCode: row.error_code === null ? null : String(row.error_code),
      statistics: this.statistics(projectId, runId)
    }
  }
}
