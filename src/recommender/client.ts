import type { Layout } from '../table/model'
import type { RecommendOptions, ShotRecommendation } from './types'
import type { WorkerRequest, WorkerResponse } from './worker'

let workerInstance: Worker | null = null
let nextRequestId = 1
const pending = new Map<
  number,
  { resolve: (r: ShotRecommendation) => void; reject: (err: Error) => void }
>()

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
    })
    workerInstance.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const { requestId, recommendation, error } = e.data
      const entry = pending.get(requestId)
      if (!entry) return
      pending.delete(requestId)
      if (error || !recommendation) {
        entry.reject(new Error(error ?? 'No recommendation returned'))
      } else {
        entry.resolve(recommendation)
      }
    }
    workerInstance.onerror = (e) => {
      const err = new Error(e.message || 'Shot recommender worker error')
      for (const entry of pending.values()) {
        entry.reject(err)
      }
      pending.clear()
      workerInstance?.terminate()
      workerInstance = null
    }
  }
  return workerInstance
}

/**
 * Run the shot recommender in a background Web Worker so the UI never freezes.
 */
export function recommendShotAsync(
  layout: Layout,
  options?: RecommendOptions,
): Promise<ShotRecommendation> {
  if (typeof Worker === 'undefined') {
    return import('./recommender').then((m) => m.recommendShot(layout, options))
  }
  const worker = getWorker()
  const requestId = nextRequestId++
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject })
    const req: WorkerRequest = { requestId, layout, options }
    worker.postMessage(req)
  })
}
