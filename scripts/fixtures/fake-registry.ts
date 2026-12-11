// Preloaded by should-publish.test.ts in place of the npm registry: every
// request answers FAKE_NPM_STATUS and its URL is written to stderr.
const npmStatus = Number(process.env.FAKE_NPM_STATUS)

Object.assign(globalThis, {
  fetch: (url: string): Promise<Response> => {
    process.stderr.write(`fetch ${url}\n`)
    return Promise.resolve(new Response(null, { status: npmStatus }))
  }
})
