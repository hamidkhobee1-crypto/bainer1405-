-- Migration 004 — Quant Oracle v4.0.0 (§15 مأموریت)
-- اجرای یک‌باره روی دیتابیس موجود Turso:
--   turso db shell <db-name> < deploy/turso/migrations/004_quant_oracle_v4.sql
-- یا از طریق API مدیریتی: POST /api/schema با هدر X-Admin-Token
-- نکته: ALTER تکراری خطای duplicate column می‌دهد؛ عمداً idempotent نیست و
-- اجرای دوم فقط در مسیر /api/schema (با نادیده‌گرفتن خطای duplicate) مجاز است.

-- ۱) ستون‌های ممیزی سیگنال (همه nullable — سازگار با رکوردهای قدیمی)
ALTER TABLE signal_records ADD COLUMN entry_source TEXT;
ALTER TABLE signal_records ADD COLUMN strategy_version TEXT;
ALTER TABLE signal_records ADD COLUMN decision_version TEXT;
ALTER TABLE signal_records ADD COLUMN weights_version TEXT;
ALTER TABLE signal_records ADD COLUMN model_version TEXT;
ALTER TABLE signal_records ADD COLUMN calibrated_probability REAL;
ALTER TABLE signal_records ADD COLUMN market_regime TEXT;
ALTER TABLE signal_records ADD COLUMN final_tier TEXT;
ALTER TABLE signal_records ADD COLUMN data_quality_score INTEGER;

-- ۲) دفترچهٔ مراحل تصمیم هر سیگنال (§6: دلایل تأیید/رد + وزن مؤثر هر عامل)
CREATE TABLE IF NOT EXISTS signal_evaluations (
  id            TEXT PRIMARY KEY,          -- مثل <signal_id>:eval
  signal_id     TEXT NOT NULL,
  evaluated_at  INTEGER NOT NULL,
  stages        TEXT,                      -- JSON آرایهٔ DecisionStageResult
  call_score    REAL,
  put_score     REAL,
  final_tier    TEXT,
  model_version TEXT,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX IF NOT EXISTS idx_signal_evaluations_signal ON signal_evaluations (signal_id);

-- ۳) کش کندل تاریخی برای بک‌تست سمت سرور
CREATE TABLE IF NOT EXISTS candle_data (
  asset_id    TEXT NOT NULL,
  tf          TEXT NOT NULL,
  open_time   INTEGER NOT NULL,
  open        REAL NOT NULL,
  high        REAL NOT NULL,
  low         REAL NOT NULL,
  close       REAL NOT NULL,
  volume      REAL NOT NULL,
  source      TEXT,
  received_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (asset_id, tf, open_time)
);

-- ۴) عکس‌های لحظه‌ای وضعیت بازار (رژیم/ساختار) برای پایش تغییر رفتار بازار
CREATE TABLE IF NOT EXISTS market_snapshots (
  id        TEXT PRIMARY KEY,              -- <asset>:<tf>:<open_time>
  asset_id  TEXT NOT NULL,
  tf        TEXT NOT NULL,
  regime    TEXT,
  metrics   TEXT,                          -- JSON RegimeMetrics
  taken_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_snapshots_asset ON market_snapshots (asset_id, taken_at DESC);

-- ۵) نسخه‌بندی استراتژی (§12) — append-only
CREATE TABLE IF NOT EXISTS strategy_versions (
  id              TEXT PRIMARY KEY,        -- <strategyId>@<version>
  strategy_id     TEXT NOT NULL,
  version         TEXT NOT NULL,
  weights_version TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('champion', 'challenger', 'retired')),
  activated_at    INTEGER NOT NULL,
  notes           TEXT,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

-- ۶) اجراهای بک‌تست سمت سرور
CREATE TABLE IF NOT EXISTS backtest_runs (
  id         TEXT PRIMARY KEY,
  asset_id   TEXT NOT NULL,
  tf         TEXT NOT NULL,
  mode       TEXT NOT NULL,
  params     TEXT,
  result     TEXT,                         -- JSON WalkForwardResult
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX IF NOT EXISTS idx_backtest_runs_asset ON backtest_runs (asset_id, created_at DESC);

-- ۷) مدل‌های کالیبراسیون (§7) — هر بار آموزش، ردیف جدید (نسخهٔ قبلی قابل بازیابی)
CREATE TABLE IF NOT EXISTS calibration_models (
  id         TEXT PRIMARY KEY,             -- <model_version>:<trainedAt>
  model      TEXT NOT NULL,                -- JSON کامل CalibrationModel
  method     TEXT NOT NULL,
  n_train    INTEGER NOT NULL,
  n_holdout  INTEGER NOT NULL,
  brier      REAL,
  log_loss   REAL,
  ece10      REAL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

-- ۸) متریک‌های عملکرد دوره‌ای (§13)
CREATE TABLE IF NOT EXISTS performance_metrics (
  id          TEXT PRIMARY KEY,
  computed_at INTEGER NOT NULL,
  window      TEXT NOT NULL,               -- مثل recent-30
  win_rate    REAL,
  ci_low      REAL,
  ci_high     REAL,
  payload     TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

-- ۹) رویدادهای کیفیت داده (§8)
CREATE TABLE IF NOT EXISTS data_quality_events (
  id            TEXT PRIMARY KEY,
  asset_id      TEXT NOT NULL,
  tf            TEXT NOT NULL,
  source        TEXT NOT NULL,
  status        TEXT NOT NULL,
  quality_score INTEGER,
  issues        TEXT,
  checked_at    INTEGER NOT NULL
);

-- ۱۰) گزارش ممیزی سیستم (§16) — append-only
CREATE TABLE IF NOT EXISTS system_audit_logs (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     INTEGER NOT NULL,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ip     TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON system_audit_logs (at DESC);

-- ۱۱) نمای سازگاری با نام‌گذاری §15 مأموریت — بدون شکستن جدول فعال
CREATE VIEW IF NOT EXISTS signals AS SELECT * FROM signal_records;
