export type ManagerRoleCounts = {
  admin: number;
  hr: number;
  manager: number;
  employee: number;
};

export type ManagerReview = {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  reviewer: string;
  score: number;
  cycleName: string | null;
  createdAt: string | null;
};

export type ManagerPendingReview = {
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  jobTitle: string;
};

export type ManagerRosterRow = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  jobTitle: string;
  status: string;
  checkInTime: string | null;
};

export type ManagerCycle = {
  id: string;
  name: string;
  startsOn: string | null;
  endsOn: string | null;
};

export interface ManagerDashboardPayload {
  department: string | null;
  managerName: string;
  timezone: string;
  generatedAt: string;
  headcount: {
    total: number;
    active: number;
    onLeave: number;
    inactive: number;
    byRole: ManagerRoleCounts;
  };
  performance: {
    averageScore: number | null;
    reviewCount: number;
    reviewedEmployees: number;
    pendingReviews: number;
    activeCycle: ManagerCycle | null;
  };
  attendance: {
    date: string;
    present: number;
    late: number;
    absent: number;
    onLeave: number;
    total: number;
    rate: number;
    monthPresent: number;
    monthLate: number;
    monthRecords: number;
  };
  leave: {
    pending: number;
    approved: number;
    rejected: number;
  };
  roster: ManagerRosterRow[];
  recentReviews: ManagerReview[];
  pendingReviewList: ManagerPendingReview[];
}
