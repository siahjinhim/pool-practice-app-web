import type { Layout } from '../table/model'
import { recommendShot } from './recommender'
import type { RecommendOptions, ShotRecommendation } from './types'

export interface WorkerRequest {
  requestId: number
  layout: Layout
  options?: RecommendOptions
}

export interface WorkerResponse {
  requestId: number
  recommendation?: ShotRecommendation
  error?: string
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { requestId, layout, options } = e.data
  try {
    const recommendation = recommendShot(layout, options)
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
