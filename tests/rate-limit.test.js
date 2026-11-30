const test = require("node:test");
const assert = require("node:assert/strict");
const rateLimit = require("../src/middleware/rate-limit");

test("public reads separate guest browser, broad IP, search and authenticated buckets", () => {
  const guestSessionId = "755d0b4a-2c2f-4ad4-8c15-a17f78b97240";
  const guest = {
    actor: null,
    headers: { "x-guest-session-id": guestSessionId },
    ip: "192.0.2.9",
    query: {},
  };
  assert.deepEqual(rateLimit.publicReadDescriptors(guest), [
    { key: `public-read:g:${guestSessionId}`, limit: 90 },
    { key: "public-read:ip:192.0.2.9", limit: 600 },
  ]);
  assert.deepEqual(
    rateLimit.publicReadDescriptors({ ...guest, query: { q: "молитва" } }),
    [
      { key: `public-read:g:${guestSessionId}`, limit: 90 },
      { key: `public-search:g:${guestSessionId}`, limit: 20 },
      { key: "public-read:ip:192.0.2.9", limit: 600 },
    ],
  );
  assert.deepEqual(
    rateLimit.publicReadDescriptors({ actor: { userId: 42n } }),
    [{ key: "public-read:u:42", limit: 300 }],
  );
});
