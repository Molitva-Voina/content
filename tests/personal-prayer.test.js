const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const personalPrayers = require("../src/services/personal-prayer-service");

const owner = 17n;

test("personal prayer creation binds the text to the authenticated owner", async () => {
  const original = repo.create;
  try {
    repo.create = async (model, args) => {
      assert.equal(model, "personalPrayer");
      assert.equal(args.data.ownerUserId, owner);
      assert.equal(args.data.kind, "AKATHIST");
      return { id: 1n, ...args.data };
    };
    const result = await personalPrayers.create(
      { kind: "akathist", name: "Мой акафист", body: "Полный текст" },
      owner,
    );
    assert.equal(result.ownerUserId, owner);
  } finally {
    repo.create = original;
  }
});

test("personal prayer update cannot address another user's text", async () => {
  const originalFindFirst = repo.findFirst;
  const originalUpdate = repo.update;
  try {
    repo.findFirst = async (model, args) => {
      assert.equal(model, "personalPrayer");
      assert.deepEqual(args.where, { id: 9n, ownerUserId: owner });
      return null;
    };
    repo.update = async () => assert.fail("foreign text must not be updated");
    await assert.rejects(
      () => personalPrayers.update(9n, { name: "Чужой текст" }, owner),
      (error) =>
        error.statusCode === 404 && error.code === "PERSONAL_PRAYER_NOT_FOUND",
    );
  } finally {
    repo.findFirst = originalFindFirst;
    repo.update = originalUpdate;
  }
});

test("personal prayer rejects unsupported kinds and active HTML", async () => {
  assert.throws(
    () =>
      personalPrayers.create(
        { kind: "BOOK", name: "Текст", body: "Текст" },
        owner,
      ),
    (error) => error.statusCode === 400 && error.code === "VALIDATION_FAILED",
  );
  const original = repo.create;
  try {
    repo.create = async (_model, args) => args.data;
    const result = await personalPrayers.create(
      {
        kind: "prayer",
        name: "Молитва",
        body: "Текст",
        bodyHtml: '<p onclick="alert(1)">Текст</p><script>alert(1)</script>',
      },
      owner,
    );
    assert.equal(result.bodyHtml, "<p>Текст</p>");
  } finally {
    repo.create = original;
  }
});
