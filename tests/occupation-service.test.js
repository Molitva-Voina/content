const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const occupations = require("../src/services/occupation-service");

test("public occupation catalog is active, stable and sorted", async () => {
  const original = repo.findMany;
  try {
    repo.findMany = async (model, args) => {
      assert.equal(model, "occupation");
      assert.deepEqual(args.where, { isActive: true });
      assert.deepEqual(args.orderBy, [
        { sortOrder: "asc" },
        { name: "asc" },
        { id: "asc" },
      ]);
      return [{ id: 1n, name: "Врач", sortOrder: 10 }];
    };
    assert.deepEqual(await occupations.listPublicOccupations(), [
      { id: 1n, name: "Врач", sortOrder: 10 },
    ]);
  } finally {
    repo.findMany = original;
  }
});

test("new user occupation is normalized and proposed as inactive", async () => {
  const original = repo.upsert;
  try {
    repo.upsert = async (model, args) => {
      assert.equal(model, "occupation");
      assert.equal(args.where.normalizedName, "учитель");
      assert.equal(args.create.name, "Учитель");
      assert.equal(args.create.isActive, false);
      return { id: 8n, ...args.create };
    };
    assert.deepEqual(
      await occupations.resolveContactOccupation(
        { occupationId: undefined, occupation: "  Учитель  " },
        null,
      ),
      { occupationId: 8n, occupation: "Учитель" },
    );
  } finally {
    repo.upsert = original;
  }
});
