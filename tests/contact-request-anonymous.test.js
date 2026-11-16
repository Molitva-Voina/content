const test = require("node:test");
const assert = require("node:assert/strict");
const settings = require("../src/config/settings");
const repo = require("../src/repositories/content-repository");
const outbox = require("../src/services/outbox-service");
const requests = require("../src/services/contact-request-service");

test("anonymous contact request keeps legacy fields and a null actor", async () => {
  const originals = {
    captchaBypass: settings.integrations.captchaBypass,
    nodeEnv: settings.api.nodeEnv,
    findUnique: repo.findUnique,
    findFirst: repo.findFirst,
    upsert: repo.upsert,
    transaction: repo.transaction,
    create: repo.create,
    record: outbox.record,
  };
  const created = [];
  try {
    settings.integrations.captchaBypass = true;
    settings.api.nodeEnv = "test";
    repo.findUnique = async () => null;
    repo.findFirst = async () => null;
    repo.upsert = async (model, args) => {
      assert.equal(model, "occupation");
      return { id: 5n, ...args.create };
    };
    repo.transaction = async (work) => work({ transaction: true });
    repo.create = async (model, args) => {
      created.push({ model, data: args.data });
      if (model === "contactRequest") return { id: 41n, ...args.data };
      return args.data;
    };
    outbox.record = async () => null;

    const result = await requests.createContactRequest(
      {
        name: "Посетитель",
        occupation: "Преподаватель",
        email: "visitor@example.org",
        phone: "+7 900 000-00-00",
        whatsapp: "+7 900 000-00-01",
        telegram: "@visitor",
        message: "Хочу узнать больше",
      },
      { actor: null, ip: "127.0.0.1", idempotencyKey: "anonymous-request-1" },
    );

    assert.equal(result.statusCode, 202);
    const request = created.find((item) => item.model === "contactRequest");
    assert.equal(request.data.userId, null);
    assert.equal(request.data.occupation, "Преподаватель");
    assert.equal(request.data.occupationId, 5n);
    assert.equal(request.data.phone, "79000000000");
    assert.equal(request.data.whatsapp, "79000000001");
    const event = created.find((item) => item.model === "contactRequestEvent");
    assert.equal(event.data.actorUserId, null);
  } finally {
    settings.integrations.captchaBypass = originals.captchaBypass;
    settings.api.nodeEnv = originals.nodeEnv;
    repo.findUnique = originals.findUnique;
    repo.findFirst = originals.findFirst;
    repo.upsert = originals.upsert;
    repo.transaction = originals.transaction;
    repo.create = originals.create;
    outbox.record = originals.record;
  }
});

test("contact request requires an occupation choice", async () => {
  await assert.rejects(
    () =>
      requests.createContactRequest(
        {
          name: "Посетитель",
          email: "visitor@example.org",
          message: "Хочу узнать больше",
        },
        { actor: null, ip: "127.0.0.1", idempotencyKey: "missing-occupation" },
      ),
    (error) => error?.code === "OCCUPATION_REQUIRED",
  );
});
