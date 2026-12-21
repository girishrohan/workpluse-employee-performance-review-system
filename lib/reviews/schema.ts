import "server-only";
import type { Database } from "@/lib/db/client";

export async function ensureReviewGovernanceSchema(db: Database): Promise<void> {
  // Extend performance_periods with config (safe additive migration)
  try {
    const cols = await db.all<{ name: string }[]>("PRAGMA table_info(performance_periods)");
    const names = new Set(cols.map((c) => c.name));
    if (!names.has("config_json")) await db.run("ALTER TABLE performance_periods ADD COLUMN config_json TEXT");
    if (!names.has("cycle_type")) await db.run("ALTER TABLE performance_periods ADD COLUMN cycle_type TEXT DEFAULT 'annual'");
    if (!names.has("template_id")) await db.run("ALTER TABLE performance_periods ADD COLUMN template_id TEXT");
    if (!names.has("duration_days")) await db.run("ALTER TABLE performance_periods ADD COLUMN duration_days INTEGER NOT NULL DEFAULT 90");
    // Backfill existing annual cycles to 90 days, others to 120
    try {
      await db.run(
        "UPDATE performance_periods SET duration_days = 90, cycle_type = '90_day' WHERE duration_days IS NULL OR duration_days = 0"
      );
    } catch (e) {
      console.error("[Reviews] performance_periods backfill notice:", e);
    }
  } catch (e) {
    console.error("[Reviews] performance_periods migration notice:", e);
  }

  await db.run(`
    CREATE TABLE IF NOT EXISTS review_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      department TEXT,
      level TEXT,
      rating_scale_max INTEGER NOT NULL DEFAULT 5,
      competencies_json TEXT NOT NULL DEFAULT '[]',
      questions_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS review_participants (
      id TEXT PRIMARY KEY,
      cycle_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      current_stage TEXT NOT NULL DEFAULT 'self',
      self_submitted_at TEXT,
      peer_submitted_at TEXT,
      manager_submitted_at TEXT,
      skip_level_submitted_at TEXT,
      hr_signed_off_at TEXT,
      released_at TEXT,
      acknowledged_at TEXT,
      final_score REAL,
      outcome_tag TEXT NOT NULL DEFAULT 'none',
      outcome_note TEXT,
      admin_score REAL,
      admin_advice TEXT,
      promotion_decision TEXT,
      promoted_role TEXT,
      promoted_title TEXT,
      award TEXT DEFAULT 'none',
      manager_score REAL,
      manager_advice TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(cycle_id, employee_id)
    )
  `);

  // Backfill new columns for existing participants
  try {
    const pCols = await db.all<{ name: string }[]>("PRAGMA table_info(review_participants)");
    const pNames = new Set(pCols.map((c) => c.name));
    if (!pNames.has("manager_score")) await db.run("ALTER TABLE review_participants ADD COLUMN manager_score REAL");
    if (!pNames.has("manager_advice")) await db.run("ALTER TABLE review_participants ADD COLUMN manager_advice TEXT");
    if (!pNames.has("admin_score")) await db.run("ALTER TABLE review_participants ADD COLUMN admin_score REAL");
    if (!pNames.has("admin_advice")) await db.run("ALTER TABLE review_participants ADD COLUMN admin_advice TEXT");
    if (!pNames.has("promotion_decision")) await db.run("ALTER TABLE review_participants ADD COLUMN promotion_decision TEXT");
    if (!pNames.has("promoted_role")) await db.run("ALTER TABLE review_participants ADD COLUMN promoted_role TEXT");
    if (!pNames.has("promoted_title")) await db.run("ALTER TABLE review_participants ADD COLUMN promoted_title TEXT");
    if (!pNames.has("award")) await db.run("ALTER TABLE review_participants ADD COLUMN award TEXT DEFAULT 'none'");
  } catch (e) {
    console.error("[Reviews] review_participants migration notice:", e);
  }

  await db.run(`
    CREATE TABLE IF NOT EXISTS review_entries (
      id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      cycle_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      author_user_id TEXT NOT NULL,
      author_role TEXT NOT NULL,
      stage TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      rating REAL,
      responses_json TEXT NOT NULL DEFAULT '{}',
      comment TEXT NOT NULL DEFAULT '',
      submitted_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS review_peer_feedback (
      id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      cycle_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      author_user_id TEXT NOT NULL,
      is_anonymous INTEGER NOT NULL DEFAULT 1,
      rating REAL,
      comment TEXT NOT NULL DEFAULT '',
      submitted_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS review_audit_log (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      cycle_id TEXT,
      participant_id TEXT,
      actor_user_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Helpful indexes (best-effort)
  const idx = [
    "CREATE INDEX IF NOT EXISTS idx_review_participants_cycle ON review_participants(cycle_id)",
    "CREATE INDEX IF NOT EXISTS idx_review_participants_employee ON review_participants(employee_id)",
    "CREATE INDEX IF NOT EXISTS idx_review_entries_participant ON review_entries(participant_id)",
    "CREATE INDEX IF NOT EXISTS idx_review_entries_cycle ON review_entries(cycle_id)",
    "CREATE INDEX IF NOT EXISTS idx_review_audit_cycle ON review_audit_log(cycle_id)",
    "CREATE INDEX IF NOT EXISTS idx_review_audit_entity ON review_audit_log(entity_type, entity_id)",
  ];
  for (const s of idx) { try { await db.run(s); } catch { /* ignore */ } }
}
