export class ApiError extends Error {
  /** The HTTP status, or 0 if the server could not be reached. */
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
