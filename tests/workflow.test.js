const test = require("node:test");
const assert = require("node:assert/strict");
const { assertTransitionAllowed } = require("../src/services/workflow-service");

test("workflow accepts every specified transition", () => {
  assert.deepEqual(assertTransitionAllowed("DRAFT", "submit").slice(0, 2), [
    "IN_REVIEW",
    "SUBMITTED",
  ]);
  assert.deepEqual(assertTransitionAllowed("REJECTED", "restore").slice(0, 2), [
    "DRAFT",
    "RESTORED",
  ]);
  assert.deepEqual(assertTransitionAllowed("IN_REVIEW", "reject").slice(0, 2), [
    "REJECTED",
    "REJECTED",
  ]);
  assert.deepEqual(
    assertTransitionAllowed("IN_REVIEW", "publish").slice(0, 2),
    ["PUBLISHED", "PUBLISHED"],
  );
  assert.deepEqual(
    assertTransitionAllowed("PUBLISHED", "archive").slice(0, 2),
    ["ARCHIVED", "ARCHIVED"],
  );
  assert.deepEqual(assertTransitionAllowed("ARCHIVED", "restore").slice(0, 2), [
    "DRAFT",
    "RESTORED",
  ]);
});

test("workflow rejects forbidden transitions", () => {
  assert.throws(
    () => assertTransitionAllowed("DRAFT", "publish"),
    (error) =>
      error.statusCode === 409 && error.code === "WORKFLOW_TRANSITION_INVALID",
  );
  assert.throws(
    () => assertTransitionAllowed("PUBLISHED", "submit"),
    (error) => error.statusCode === 409,
  );
});
