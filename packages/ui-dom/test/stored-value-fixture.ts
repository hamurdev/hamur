export class Channel extends EventTarget {
  static open: Channel[] = []
  static sent: unknown[] = []
  constructor(readonly name: string) {
    super()
    Channel.open.push(this)
  }
  postMessage(data: unknown) {
    if (!Channel.open.includes(this)) throw new DOMException('Closed', 'InvalidStateError')
    Channel.sent.push(data)
    for (const other of Channel.open) {
      if (other !== this && other.name === this.name) {
        other.dispatchEvent(new MessageEvent('message', { data }))
      }
    }
  }
  close() {
    Channel.open = Channel.open.filter((each) => each !== this)
  }
}
