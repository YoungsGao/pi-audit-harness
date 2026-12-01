import type { PathDetail } from '../../../shared/scan-contracts'
import { publicAnalysisText } from '../../../shared/path-detail-view'

import { templateTitles } from '../template-titles'

export function PathReviewGuide({ detail }: { detail: PathDetail }): React.JSX.Element {
  const rule = detail.ruleId
  const sink = detail.steps.find((s) => s.edge.uid === detail.sinkEdgeUid)
  if (!rule || !Object.hasOwn(templateTitles, rule)) return <p>当前路径没有对应的内置指引。</p>
  return (
    <p data-testid="path-review-guide">
      {detail.manualPoint ? '手工调查指引' : '自动匹配指引'} ·{' '}
      <strong>{templateTitles[rule]}</strong>
      {sink && <>（{publicAnalysisText(sink.edge.calledFunctionName)}）</>}
    </p>
  )
}
