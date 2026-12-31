import { createHash } from 'node:crypto'

export class WorkflowError extends Error {
  constructor(message, options) {
    super(message, options)
    this.name = 'WorkflowError'
  }
}

export function digest(text) {
  return createHash('sha256').update(text).digest('hex')
}
