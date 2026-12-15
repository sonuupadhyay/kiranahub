# Capacity Planning & Extreme Scalability Architecture (`docs/CAPACITY_PLANNING.md`)

## 1. Explicit Definition of "100 Million Users within One Minute"
Because "100M users" can mean fundamentally different workloads, we explicitly distinguish:
- **Registered / Monthly Active User Base:** 100M total accounts.
- **Peak 1-Minute Active / Concurrent Users Scenario:** If 100M users send requests within a 60-second window (e.g., an extreme flash sale or festival spike), that averages:
  - **Incoming Requests per Second (RPS):** $100{,}000{,}000 / 60 \approx 1.67\text{M RPS}$ (and burst peaks up to $3\text{M+ RPS}$).
  - **Concurrent Keep-Alive Connections:** Assuming 3s average session/request cycle or WebSocket/HTTP2 multiplexing, ~5M–10M concurrent open connections across edge PoPs.
- **Honest Engineering Statement:** A single local Node.js + standalone MongoDB node **cannot** serve 1.67M RPS. Below are the **actual measured single-node baseline metrics** from our local benchmark (`backend/src/tests/loadtest.ts`), followed by the exact horizontal scaling architecture required to reach 100M users/minute.

---

## 2. Measured Single-Node Local Baseline (`npm --prefix backend run loadtest`)
Executed locally against Express + MongoDB (`127.0.0.1:27017`) on `2026-12-14`:

| Stage | Endpoint | Concurrency | Total Reqs | Errors | Measured RPS | p50 (ms) | p95 (ms) | p99 (ms) | Observation |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | `GET /api/products?mode=b2c&pincode=462001&limit=20` | 10 | 100 | 0 | 20 | 329.43 | 1806.45 | 2015.33 | Uncached MongoDB query + `distinct('brand')` + cold start |
| 1 | `GET /api/products?mode=b2c&pincode=462001&limit=20` | 25 | 250 | 50 | 47 | 616.53 | 770.41 | 830.42 | Requests 301–350 cleanly rejected with HTTP `429` (`apiLimiter: 300/min`) |
| 2 | `GET /api/products?mode=b2c&pincode=462001&limit=20` | 50 | 500 | 500 | 470 | 88.69 | 175.21 | 227.37 | Rate-limiter backpressure protected DB under burst |
| 3 | `GET /health` | 50 | 500 | 0 | 682 | 70.25 | 114.24 | 124.91 | Pure Node/Express health check |

### Identified Bottlenecks from Local Run
1. `GET /api/products` runs multiple MongoDB queries (`find`, `countDocuments`, `Inventory.find`, `Shop.find`, `Product.distinct`) synchronously on every hit instead of reading from Redis hot-pincode cache.
2. Per-IP `express-rate-limit` is in-memory on one process; distributed clusters require Redis-backed sliding-window rate limiting per user/API key/IP.

---

## 3. Target Architecture & Sizing for 1.67M RPS (100M Users / Minute)

| Layer | Scaling Strategy | Estimated Target Sizing |
|---|---|---|
| **CDN & Edge Cache** | Offload 85–90% of public catalog, category, pincode & static JS/images to CloudFront / Cloudflare Edge PoPs (`Cache-Control: s-maxage=30, stale-while-revalidate=60`) | ~1.4M RPS absorbed at Edge; ~270k RPS reaches Origin |
| **Stateless API Tier** | Kubernetes HPA / Cloud Load Balancers running stateless Node.js pods (`~1,500–2,000 RPS/pod` with Redis cache) | ~180–250 API pods across 3+ Availability Zones |
| **Distributed Cache (Redis Cluster)** | Cache hot pincode catalogs, shop metadata, stock availability snapshots, rate-limit counters, and idempotency keys | 12-shard Redis Cluster (~1.5M ops/sec, ~128 GB RAM) |
| **Search Infrastructure** | Offload full-text & autocomplete queries to OpenSearch / Typesense cluster instead of MongoDB `$regex` | 6–9 search nodes with read replicas |
| **Database (MongoDB Sharded Cluster)** | Shard key `{ sellerId: "hashed" }` for `products`, `inventories`, `orders`; `{ userId: "hashed" }` for `users`, `carts`; Read Preference `secondaryPreferred` for reads, `majority` write concern for atomic stock & ledger writes | 16–24 shards (each 3-node Replica Set) + connection pool `maxPoolSize=100` |
| **Async Queues & Workers** | Offload notifications (SMS/WhatsApp/Email), audit log batching, invoice PDF generation, settlement batching, and analytics aggregation to Kafka / RabbitMQ / BullMQ | ~50k–100k events/sec queue throughput |
| **Bandwidth & Storage** | ~15 KB avg compressed JSON + cached assets; ~40 TB/month hot operational DB + S3 object storage for invoices/images/backups | 40+ Gbps aggregate origin/CDN egress |
| **Estimated Cloud Cost (Order of Magnitude)** | At sustained 100M active users/month (with burst autoscaling for flash peaks): CDN + K8s + Managed MongoDB Sharded + Redis + Kafka + Observability | ~\$45,000–\$120,000/month depending on sustained vs burst duty cycle (requires staged production load verification before committing capacity) |
