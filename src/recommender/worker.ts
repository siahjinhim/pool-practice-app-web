import type { Layout } from '../table/model'
import { recommendShot } from './recommender'
import type { ShotRecommendation } from './types'

export interface WorkerRequest {
  requestId: number
  layout: Layout
}

export interface WorkerResponse {
  requestId: number
  recommendation?: ShotRecommendation
  error?: string
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { requestId, layout } = e.data
  try {
    const recommendation = recommendShot(layout)
    const msg: WorkerResponse = { requestId, recommendation }
    self.postMessage(msg)
  } catch (err) {
    const msg: WorkerResponse = {
      requestId,
      error: err instanceof Error ? err.message : 'Shot calculation failed',
    }
    self.postMessage(msg)
  }
}
