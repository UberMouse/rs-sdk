/**
 * All a child process prints, in little more memory than the text itself. `new Response(stream).text()` keeps some 256 KB for every
 * chunk until the stream ends (Bun 1.3.13): six children printing 1.2 MB between them, a line at a time, held 6 GB.
 */
export async function outputOf(stream: ReadableStream<Uint8Array>): Promise<string> {
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of stream) text += decoder.decode(chunk, { stream: true });
    return text + decoder.decode();
}
