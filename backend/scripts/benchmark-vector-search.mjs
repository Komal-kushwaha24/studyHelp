import path from "node:path";
import { createRequire } from "node:module";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const require = createRequire(import.meta.url);
const { Client } = require("pg");

const DIMS = 1536;
const CHUNKS_PER_DOC = 50;
const TOP_K = 5;
const RUNS = 6;
const WARMUP = 1;
const TIERS = [500, 2000];

// Seeded PRNG so runs are reproducible across machines.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeVectorLiteral(rng, dims = DIMS) {
  const arr = new Array(dims);
  let normSq = 0;
  for (let i = 0; i < dims; i += 1) {
    const v = rng() * 2 - 1;
    arr[i] = v;
    normSq += v * v;
  }
  const invNorm = 1 / Math.sqrt(normSq || 1);
  for (let i = 0; i < dims; i += 1) {
    arr[i] = (arr[i] * invNorm).toFixed(5);
  }
  return `[${arr.join(",")}]`;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function extractExecutionTime(explainRows) {
  for (const r of explainRows) {
    const line = r["QUERY PLAN"];
    const match = /Execution Time:\s*([\d.]+)\s*ms/.exec(line);
    if (match) return Number(match[1]);
  }
  return null;
}

async function runBenchmarkForTier(client, totalRows) {
  await client.query(`DROP TABLE IF EXISTS pg_temp.bench_chunks`);
  await client.query(`
    CREATE TEMP TABLE bench_chunks (
      id bigserial PRIMARY KEY,
      user_id int NOT NULL,
      document_id int NOT NULL,
      embedding vector(${DIMS}) NOT NULL
    )
  `);

  const docCount = Math.max(1, Math.floor(totalRows / CHUNKS_PER_DOC));

  // Generate 1536-dim vectors directly inside PostgreSQL so zero MB upload over Wi-Fi.
  await client.query(`SELECT setseed(0.42)`);
  await client.query(
    `INSERT INTO pg_temp.bench_chunks (user_id, document_id, embedding)
     SELECT
       ((g / $2) % 5)::int,
       (g / $2)::int,
       (SELECT array_agg((random() * 2 - 1)::real) FROM generate_series(1, $3) WHERE g >= 0)::vector
     FROM generate_series(0, $1 - 1) AS g`,
    [totalRows, CHUNKS_PER_DOC, DIMS],
  );
  console.error(`tier=${totalRows} inserted`);

  await client.query(
    `CREATE INDEX bench_chunks_owner_doc_idx ON pg_temp.bench_chunks (user_id, document_id)`,
  );
  await client.query(`ANALYZE pg_temp.bench_chunks`);
  console.error(`tier=${totalRows} btree+analyzed`);

  const queryVec = makeVectorLiteral(mulberry32(9999));
  const targetUser = 0;
  const targetDoc = 0;

  const filteredSql = `
    SELECT id
    FROM pg_temp.bench_chunks
    WHERE user_id = $1 AND document_id = $2
    ORDER BY embedding <=> $3::vector ASC
    LIMIT ${TOP_K}
  `;
  const globalSql = `
    SELECT id
    FROM pg_temp.bench_chunks
    ORDER BY embedding <=> $1::vector ASC
    LIMIT ${TOP_K}
  `;

  // Exact ground truth & latency (disable indexscan for exact scan baseline on global).
  await client.query(`SET enable_indexscan = on`);
  const exactFilteredIds = (
    await client.query(filteredSql, [targetUser, targetDoc, queryVec])
  ).rows.map((r) => r.id);
  const exactGlobalIds = (
    await client.query(globalSql, [queryVec])
  ).rows.map((r) => r.id);

  const exactFilteredTimes = [];
  for (let i = 0; i < WARMUP + RUNS; i += 1) {
    const plan = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${filteredSql}`, [
      targetUser,
      targetDoc,
      queryVec,
    ]);
    if (i >= WARMUP) exactFilteredTimes.push(extractExecutionTime(plan.rows));
  }

  const exactGlobalTimes = [];
  for (let i = 0; i < WARMUP + RUNS; i += 1) {
    const plan = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${globalSql}`, [queryVec]);
    if (i >= WARMUP) exactGlobalTimes.push(extractExecutionTime(plan.rows));
  }
  console.error(`tier=${totalRows} exact done`);

  // Build HNSW index inside temp table and measure build time + size.
  const buildStart = Date.now();
  await client.query(
    `CREATE INDEX bench_chunks_hnsw_idx ON pg_temp.bench_chunks USING hnsw (embedding vector_cosine_ops)`,
  );
  const buildMs = Date.now() - buildStart;
  await client.query(`ANALYZE pg_temp.bench_chunks`);
  console.error(`tier=${totalRows} hnsw built in ${buildMs}ms`);

  const sizeRes = await client.query(
    `SELECT pg_size_pretty(pg_relation_size('pg_temp.bench_chunks_hnsw_idx')) AS pretty,
            pg_relation_size('pg_temp.bench_chunks_hnsw_idx')::bigint AS bytes`,
  );

  // Force HNSW planner path for global & filtered comparisons.
  await client.query(`SET hnsw.ef_search = 40`);
  await client.query(`SET enable_seqscan = off`);

  const hnswFilteredRes = await client.query(filteredSql, [targetUser, targetDoc, queryVec]);
  const hnswFilteredIds = hnswFilteredRes.rows.map((r) => r.id);
  const hnswGlobalRes = await client.query(globalSql, [queryVec]);
  const hnswGlobalIds = hnswGlobalRes.rows.map((r) => r.id);

  const hnswFilteredTimes = [];
  for (let i = 0; i < WARMUP + RUNS; i += 1) {
    const plan = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${filteredSql}`, [
      targetUser,
      targetDoc,
      queryVec,
    ]);
    if (i >= WARMUP) hnswFilteredTimes.push(extractExecutionTime(plan.rows));
  }

  const hnswGlobalTimes = [];
  for (let i = 0; i < WARMUP + RUNS; i += 1) {
    const plan = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${globalSql}`, [queryVec]);
    if (i >= WARMUP) hnswGlobalTimes.push(extractExecutionTime(plan.rows));
  }

  const hnswFilteredSamplePlan = (
    await client.query(`EXPLAIN ${filteredSql}`, [targetUser, targetDoc, queryVec])
  ).rows.map((r) => r["QUERY PLAN"]).join(" | ");

  await client.query(`SET enable_seqscan = on`);
  await client.query(`DROP TABLE IF EXISTS pg_temp.bench_chunks`);

  const recall = (found, truth) => {
    const truthSet = new Set(truth);
    return Number((found.filter((id) => truthSet.has(id)).length / Math.max(1, truth.length)).toFixed(4));
  };

  return {
    totalRows,
    docs: docCount,
    chunksPerDoc: CHUNKS_PER_DOC,
    hnswBuildMs: buildMs,
    hnswIndexSize: sizeRes.rows[0].pretty,
    filteredExact: {
      p50Ms: percentile(exactFilteredTimes, 50),
      p95Ms: percentile(exactFilteredTimes, 95),
      returned: exactFilteredIds.length,
      recallAt5: 1,
    },
    filteredWithHnswPresent: {
      p50Ms: percentile(hnswFilteredTimes, 50),
      p95Ms: percentile(hnswFilteredTimes, 95),
      returned: hnswFilteredIds.length,
      recallAt5: recall(hnswFilteredIds, exactFilteredIds),
      plannerSnippet: hnswFilteredSamplePlan.slice(0, 140),
    },
    globalExact: {
      p50Ms: percentile(exactGlobalTimes, 50),
      p95Ms: percentile(exactGlobalTimes, 95),
      returned: exactGlobalIds.length,
      recallAt5: 1,
    },
    globalHnsw: {
      p50Ms: percentile(hnswGlobalTimes, 50),
      p95Ms: percentile(hnswGlobalTimes, 95),
      returned: hnswGlobalIds.length,
      recallAt5: recall(hnswGlobalIds, exactGlobalIds),
    },
  };
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`SET statement_timeout = '90s'`);
  try {
    const ver = await client.query(
      `SELECT extversion FROM pg_extension WHERE extname = 'vector'`,
    );
    const results = [];
    for (const tier of TIERS) {
      results.push(await runBenchmarkForTier(client, tier));
    }
    console.log(JSON.stringify({
      benchmarkedAt: new Date().toISOString(),
      pgvectorVersion: ver.rows[0]?.extversion ?? "unknown",
      dims: DIMS,
      topK: TOP_K,
      runsPerMode: RUNS,
      warmupRuns: WARMUP,
      results,
    }, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Benchmark failed:", err?.message || err);
  process.exitCode = 1;
});
