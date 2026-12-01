import { useState } from 'react'
import type { StreamFrame } from '../../../shared/sse-contracts'
import { publicAnalysisText } from '../../../shared/path-detail-view'
import { buildConversation, toolStateLabels, turnHeadline } from '../../../shared/conversation-view'
import type { ConversationTurn, TurnStep } from '../../../shared/conversation-view'

function ToolsIcon(): React.JSX.Element {
  return (
    <svg className="activity-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M14.5 6.5a4 4 0 0 0-5.3 5.1L4 16.8 7.2 20l5.2-5.2a4 4 0 0 0 5.1-5.3l-2.6 2.6-2.4-.6-.6-2.4Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function StepItem({ step, running }: { step: TurnStep; running: boolean }): React.JSX.Element {
  if (step.kind === 'note')
    return (
      <li className="activity-note">
        <p className="activity-message">{publicAnalysisText(step.text)}</p>
      </li>
    )
  if (step.kind === 'notice')
    return (
      <li className="activity-step-notice" data-tone={step.tone}>
        {publicAnalysisText(step.text)}
      </li>
    )
  const state = step.state === 'running' && !running ? 'stale' : step.state
  return (
    <li className="activity-tool" data-state={state}>
      <span className="activity-tool-dot" aria-hidden="true" />
      <span className="activity-tool-name">{step.label}</span>
      {step.target && (
        <span className="activity-tool-target">{publicAnalysisText(step.target)}</span>
      )}
      <span className="activity-tool-state">
        {state === 'stale' ? '未收到完成记录' : toolStateLabels[step.state]}
      </span>
      {step.durationMs !== undefined && <small>{step.durationMs} ms</small>}
      {step.note && <p>{publicAnalysisText(step.note)}</p>}
    </li>
  )
}

function TurnBlock({
  turn,
  live,
  running
}: {
  turn: ConversationTurn
  live: boolean
  running: boolean
}): React.JSX.Element | null {
  // The live round stays expanded; it folds itself once the model answers.
  const [open, setOpen] = useState(live)
  const [wasLive, setWasLive] = useState(live)
  if (live !== wasLive) {
    setWasLive(live)
    setOpen(live)
  }
  if (!turn.steps.length && !turn.summary && !turn.next) return null
  return (
    <details
      className="activity-tools"
      data-live={live || undefined}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <ToolsIcon />
        <span>{turn.reasoning || turn.toolCount ? turnHeadline(turn) : '查看本轮记录'}</span>
        {live && <span className="activity-live-tag">进行中</span>}
      </summary>
      {turn.steps.length > 0 && (
        <ol className="activity-steps">
          {turn.steps.map((step) => (
            <StepItem key={step.id} step={step} running={running} />
          ))}
        </ol>
      )}
      {(turn.summary || turn.next) && (
        <div className="activity-decision">
          {turn.summary && <p className="activity-summary">{publicAnalysisText(turn.summary)}</p>}
          {turn.next && (
            <p className="activity-next">
              <span>下一步</span>
              {publicAnalysisText(turn.next)}
            </p>
          )}
        </div>
      )}
    </details>
  )
}

export function ConversationActivity({
  frames,
  running
}: {
  frames: StreamFrame[]
  running: boolean
}): React.JSX.Element | null {
  const view = buildConversation(frames)
  const last = view.items.at(-1)
  const liveTurn = running && last?.kind === 'turn' && !last.closed ? last.id : null
  if (!view.items.length && !running) return null
  return (
    <section className="conversation-activity" aria-label="分析过程">
      {view.items.map((item) =>
        item.kind === 'notice' ? (
          <p className="activity-notice" data-tone={item.tone} key={'n' + item.id}>
            {publicAnalysisText(item.text)}
          </p>
        ) : (
          <TurnBlock
            key={'t' + item.id}
            turn={item}
            live={item.id === liveTurn}
            running={running}
          />
        )
      )}
      {running && (
        <p className="activity-live" role="status">
          <span className="activity-spinner" aria-hidden="true" />
          {view.activeTool
            ? `正在${view.activeTool.label}${view.activeTool.target ? `（${publicAnalysisText(view.activeTool.target)}）` : ''}…`
            : view.items.length
              ? '模型正在思考下一步…'
              : '正在准备材料并联系模型…'}
        </p>
      )}
    </section>
  )
}
