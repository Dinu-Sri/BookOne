/**
 * Server-sent events reader (the WHATWG event-stream format both providers stream in). Handles events split across
 * network chunks, CRLF or LF line ends, multi-line data, comments and a missing final blank line.
 */
export type SseEvent = { event: string; data: string };

export async function* readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];

  const flush = (): SseEvent | null => {
    if (data.length === 0) {
      event = '';
      return null;
    }
    const out = { event: event || 'message', data: data.join('\n') };
    event = '';
    data = [];
    return out;
  };

  const take = function* (line: string): Generator<SseEvent> {
    if (line === '') {
      const e = flush();
      if (e) yield e;
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  };

  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.search(/\r\n|\n|\r/)) !== -1) {
        const line = buffer.slice(0, nl);
        const width = buffer.startsWith('\r\n', nl) ? 2 : 1;
        // A lone \r at the very end may be the first half of \r\n: wait for the next chunk.
        if (buffer[nl] === '\r' && width === 1 && nl === buffer.length - 1) break;
        buffer = buffer.slice(nl + width);
        yield* take(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) yield* take(buffer.replace(/\r$/, ''));
    const last = flush();
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
