export const APPLICATION_STATUSES = ['new', 'shortlisted', 'interview_scheduled', 'selected', 'rejected'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const INTERVIEW_MODES = ['google_meet', 'online', 'in_office'] as const;
export type InterviewMode = (typeof INTERVIEW_MODES)[number];

export const INTERVIEW_ROUNDS = ['hr_screening', 'technical', 'final'] as const;
export type InterviewRound = (typeof INTERVIEW_ROUNDS)[number];

export const INTERVIEW_OUTCOMES = ['pending', 'selected', 'hold', 'rejected'] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export type JobApplication = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  preferred_department: string;
  preferred_role: string;
  qualification: string | null;
  graduation_year: string | null;
  skills: string | null;
  portfolio_url: string | null;
  cover_note: string | null;
  cv_file_name: string | null;
  cv_mime_type: string | null;
  has_cv: boolean;
  status: ApplicationStatus;
  hr_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type InterviewRecord = {
  id: string;
  application_id: string;
  candidate_name: string;
  candidate_email: string;
  role: string;
  scheduled_at: string;
  mode: InterviewMode;
  meeting_link: string | null;
  location: string | null;
  interviewer_name: string | null;
  interviewer_email: string | null;
  round: InterviewRound;
  status: 'scheduled' | 'completed' | 'cancelled';
  outcome: InterviewOutcome;
  feedback: string | null;
  created_at: string;
  updated_at: string;
};

export type RecruitmentDashboard = {
  total: number;
  newCount: number;
  shortlisted: number;
  interviewsScheduled: number;
  selected: number;
  rejected: number;
  byDepartment: { department: string; count: number }[];
  recent: JobApplication[];
};
