export type CycleType = "annual" | "mid_year" | "probation" | "quarterly";
export type ReviewStage = "self" | "manager" | "skip_level" | "hr_signoff";
export type ReviewStatus = "pending" | "in_progress" | "submitted" | "approved" | "released" | "acknowledged" | "reopened";
export type OutcomeTag = "none" | "promotion_nomination" | "bonus_nomination" | "pip" | "growth_plan";

export interface ReviewTemplate {
  id: string;
  name: string;
  department: string | null;
  level: string | null;
  rating_scale_max: number;
  competencies: string[]; // rubric labels
  questions: string[];
  created_by: string;
  created_at: string | null;
}

export interface CycleConfig {
  cycle_type: CycleType;
  template_id: string | null;
  tenure_cutoff_days: number;
  peer_feedback_anonymous: boolean;
  workflow: ReviewStage[]; // ordered
  eligibility_rule?: string | null;
}

export interface CycleGovernanceRow {
  period_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
  config_json: string | null;
  cycle_type: string | null;
  duration_days: number | null;
  created_at: string | null;
}

export interface ReviewParticipant {
  id: string;
  cycle_id: string;
  employee_id: string;
  employee_name: string;
  employee_code: string;
  department: string;
  manager_employee_id: string | null;
  status: ReviewStatus;
  current_stage: ReviewStage;
  self_submitted_at: string | null;
  peer_submitted_at: string | null;
  manager_submitted_at: string | null;
  skip_level_submitted_at: string | null;
  hr_signed_off_at: string | null;
  released_at: string | null;
  acknowledged_at: string | null;
  final_score: number | null;
  outcome_tag: OutcomeTag;
  outcome_note: string | null;
  admin_score: number | null;
  admin_advice: string | null;
  promotion_decision: string | null;
  promoted_role: string | null;
  promoted_title: string | null;
  manager_score: number | null;
  manager_advice: string | null;
  role: string | null;
  award: string | null;
  created_at: string | null;
  updated_at: string | null;
  employee_email?: string | null;
  job_title?: string | null;
}

export interface ReviewEntry {
  id: string;
  participant_id: string;
  cycle_id: string;
  employee_id: string;
  author_user_id: string;
  author_role: string;
  stage: ReviewStage | "peer";
  status: "draft" | "submitted";
  rating: number | null;
  responses_json: string;
  comment: string;
  submitted_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ReviewAudit {
  id: string;
  entity_type: string;
  entity_id: string;
  cycle_id: string | null;
  participant_id: string | null;
  actor_user_id: string;
  actor_role: string;
  action: string;
  old_value: string | null;
  new_value: string | null;
  reason: string | null;
  created_at: string;
}

export interface CalibrationRow {
  employee_id: string;
  employee_name: string;
  department: string;
  reviewer: string | null;
  manager_score: number | null;
  final_score: number | null;
  status: ReviewStatus;
  flags: string[];
}

