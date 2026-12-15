/** A fake Genkit SSE response: we push one "data: …" event at a time and the test decides when. */
export function fakeStream() {
  let push!: (event: object) => void;
  let end!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      push = (event) => controller.enqueue(enc.encode(`data: ${JSON.stringify(event)}\n\n`));
      end = () => controller.close();
    },
  });
  return { response: new Response(body, { status: 200 }), push: (e: object) => push(e), end: () => end() };
}
