const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildDemoPool, SERVICES, POOL_SIZE, PER_SERVICE } = require("../demo/pool");
const { DemoLog, readDemoSnapshot } = require("../demo/service");

test("seed is stable and includes exactly 4,000 unique demo logs, 800 per service", () => {
  const rows = buildDemoPool();
  assert.equal(rows.length, 4000);
  assert.equal(new Set(rows.map(row => row._id)).size, POOL_SIZE);
  for (const service of SERVICES) {
    assert.equal(rows.filter(row => row.agentname === service).length, PER_SERVICE);
  }
  assert.deepEqual(rows, buildDemoPool());
  assert.ok(rows.every(row => row.tenantId === "demo-tenant" && row.createdAt instanceof Date && Number.isFinite(row.meta.latencyMs)));
  assert.deepEqual(new Set(rows.map(row => row.level)), new Set(["info", "warn", "error"]));
});

test("snapshot initializes once, samples all five services, and only reads on subsequent refresh", async t => {
  const records = new Map();
  let writes = 0;
  let reads = 0;
  t.mock.method(DemoLog, "countDocuments", async () => records.size);
  t.mock.method(DemoLog, "bulkWrite", async operations => {
    writes++;
    operations.forEach(({ updateOne }) => {
      const row = updateOne.update.$setOnInsert;
      if (!records.has(row._id)) records.set(row._id, row);
    });
  });
  t.mock.method(DemoLog, "aggregate", async pipeline => {
    const service = pipeline[0].$match.agentname;
    assert.equal(pipeline[1].$sample.size, 1);
    const matches = [...records.values()].filter(row => row.agentname === service);
    return [matches[Math.floor(reads++ / 5) % matches.length]];
  });
  const [first, second] = await Promise.all([readDemoSnapshot(), readDemoSnapshot()]);
  assert.equal(first.poolSize, 4000);
  assert.equal(first.count, 5);
  assert.deepEqual(first.logs.map(row => row.agentname), SERVICES);
  assert.equal(second.count, 5);
  assert.equal(writes, 8);
  const third = await readDemoSnapshot();
  assert.equal(third.poolSize, 4000);
  assert.equal(records.size, 4000);
  assert.equal(writes, 8);

  // Verify the actual Express route, with only the database layer mocked.
  process.env.FRONTEND_URL = "https://helix-ai-sand.vercel.app";
  const app = require("../app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/demo/logs`, {
      headers: { Origin: process.env.FRONTEND_URL },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), process.env.FRONTEND_URL);
    const data = await response.json();
    assert.equal(data.logs.length, 5);
    assert.equal(data.poolSize, 4000);
    assert.equal(writes, 8);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
