import { createJob } from '@/features/onboarding/job'
import { UndoFailed } from '@/session/credentials'

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)))
  return { promise, resolve, reject }
}

const setUp = () => {
  const busy = jest.fn()
  const done = jest.fn()
  const failed = jest.fn()
  const job = createJob(busy)
  const start = (answer: Promise<string>) => {
    const task = jest.fn((_: AbortSignal) => answer)
    return { task, finished: job.run(task, done, failed) }
  }
  return { job, busy, done, failed, start }
}

it('ignores a second submission while the first is under way', async () => {
  const { start, done } = setUp()
  const first = deferred<string>()
  const one = start(first.promise)
  const two = start(Promise.resolve('second'))
  expect(two.task).not.toHaveBeenCalled()
  first.resolve('first')
  await one.finished
  expect(done.mock.calls).toEqual([['first']])
})

it('drops the answer for an address that has since changed', async () => {
  const { job, start, done, failed } = setUp()
  const old = deferred<string>()
  const first = start(old.promise)
  job.cancel()
  expect(first.task.mock.calls[0][0].aborted).toBe(true)
  const second = start(Promise.resolve('http://new'))
  await second.finished
  old.resolve('http://old')
  await first.finished
  expect(done.mock.calls).toEqual([['http://new']])
  expect(failed).not.toHaveBeenCalled()
})

it('drops a failure that arrives after the screen has gone', async () => {
  const { job, start, failed, busy } = setUp()
  const pending = deferred<string>()
  const { finished } = start(pending.promise)
  job.cancel()
  pending.reject(new Error('aborted'))
  await finished
  expect(failed).not.toHaveBeenCalled()
  expect(busy).toHaveBeenLastCalledWith(false)
})

it('reports a failure and frees the job for another try', async () => {
  const { start, failed, busy } = setUp()
  await start(Promise.reject(new Error('unreachable'))).finished
  expect(failed).toHaveBeenCalledWith(new Error('unreachable'))
  expect(busy.mock.calls).toEqual([[true], [false]])
  await start(Promise.resolve('again')).finished
})

it('still reports a cancelled sign-in the phone could not undo, and nothing else that failed after cancelling', async () => {
  const { job, start, failed } = setUp()
  const kept = deferred<string>()
  const first = start(kept.promise)
  job.cancel()
  kept.reject(new UndoFailed())
  await first.finished
  const other = deferred<string>()
  const second = start(other.promise)
  job.cancel()
  other.reject(new Error('aborted'))
  await second.finished
  expect(failed.mock.calls).toEqual([[expect.any(UndoFailed)]])
})
