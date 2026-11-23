export interface ProfilePerson {
  name: string;
  code: string;
  jobTitle?: string | null;
}

export interface ProfileEmployee extends ProfilePerson {
  email: string | null;
  department: string;
  status: string;
  hireDate: string | null;
  experienceYears: number;
  manager: ProfilePerson | null;
  directReports: ProfilePerson[];
}

export interface ProfileFeedback {
  id: string;
  cycleName: string;
  reviewer: string;
  score: number;
  feedback: string;
  createdAt: string | null;
}

export interface ProfileSummary {
  employee: ProfileEmployee | null;
  feedback: ProfileFeedback[];
  averageScore: number | null;
}
