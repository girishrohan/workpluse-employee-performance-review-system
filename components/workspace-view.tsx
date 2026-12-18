"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import useSWR from "swr";
import { Activity, AlertCircle, ArrowRight, ArrowUpRight, CalendarDays, Check, CirclePlus, ClipboardCheck, Clock3, Pencil, Plus, Search, Trash2, Users, X } from "lucide-react";
import { useWorkspaceRole, useWorkspaceUserId } from "@/components/workspace-user";
import { ManagerDashboard } from "@/components/manager-dashboard";
import { ReviewWorkspace } from "@/components/review-workspace";
import { AdminDashboard } from "@/components/admin-dashboard";
import { HrDashboard } from "@/components/hr-dashboard";
import { ReviewHub } from "@/components/review-hub";

type Employee = {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  department: string;
  job_title: string;
  status: "Active" | "On leave" | "Inactive";
  hire_date: string | null;
  created_at: string | null;
  average_score?: number | null;
  review_count?: number;
};

type Cycle = { 
  id: string; 
  name: string; 
  starts_on: string | null; 
  ends_on: string | null; 
  status: "Draft" | "Active" | "Completed"; 
  created_at: string | null 
};

type Assessment = { 
  id: string; 
  employee_id: string; 
  cycle_id: string; 
  reviewer: string; 
  overall_score: number; 
  feedback: string; 
  created_at: string | null 
};

type WorkspaceData = {
  employees: Employee[];
  cycles: Cycle[];
  assessments: Assessment[];
  performanceSummary?: { averageScore: number | null; reviewCount: number };
  reviewsRestricted?: boolean;
};

type Confirmation = {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
};

const EMPTY_EMPLOYEES: Employee[] = [];
const EMPTY_CYCLES: Cycle[] = [];
const EMPTY_ASSESSMENTS: Assessment[] = [];
const EMPLOYEE_ROSTER_LIMIT = 399;

export type WorkspaceSection = "dashboard" | "employees" | "cycles" | "assessments" | "reviews" | "my-reviews" | "team-reviews" | "review-management";

const pageContent: Record<WorkspaceSection, { eyebrow: string; title: string; description: string }> = {
  dashboard: { eyebrow: "YOUR WORKSPACE", title: "A clearer view of performance.", description: "Keep your people, review cycles, and conversations moving forward." },
  employees: { eyebrow: "PEOPLE DIRECTORY", title: "People make the progress.", description: "Manage your team roster and keep employee details up to date." },
  cycles: { eyebrow: "REVIEW CADENCE", title: "Make every review count.", description: "Plan review windows and bring a consistent rhythm to growth." },
  assessments: { eyebrow: "REVIEW RECORDS", title: "Turn feedback into forward motion.", description: "Capture thoughtful assessments and keep a clear record of progress." },
  reviews: { eyebrow: "REVIEW GOVERNANCE", title: "Run fair, complete review cycles.", description: "Configure cycles, monitor completion, calibrate ratings, and manage approvals and outcomes." },
  "my-reviews": { eyebrow: "MY REVIEWS", title: "My reviews", description: "See what to do now, submit your self-review, and track your final result." },
  "team-reviews": { eyebrow: "TEAM REVIEWS", title: "Team reviews", description: "Evaluate your direct reports and keep track of your own review." },
  "review-management": { eyebrow: "REVIEW MANAGEMENT", title: "Review management", description: "Set up cycles, monitor evaluations, calibrate fairly, and release results." },
};

const employeePageContent: Record<WorkspaceSection, { eyebrow: string; title: string; description: string }> = {
  dashboard: { eyebrow: "YOUR PERFORMANCE", title: "Your growth, in focus.", description: "See your review cycles and the feedback shared with you." },
  employees: { eyebrow: "NOT AVAILABLE", title: "Your profile is private.", description: "Ask an administrator or HR partner if you need to update employee records." },
  cycles: { eyebrow: "REVIEW CADENCE", title: "Your review timeline.", description: "Follow the review windows that include you." },
  assessments: { eyebrow: "YOUR FEEDBACK", title: "Your review history.", description: "Reflect on the feedback and scores shared with you." },
  reviews: { eyebrow: "MY REVIEW CYCLE", title: "Your review tasks and outcomes.", description: "Complete self/peer feedback, track progress, and acknowledge released reviews." },
  "my-reviews": { eyebrow: "MY REVIEWS", title: "My reviews", description: "See what to do now, submit your self-review, and track your final result." },
  "team-reviews": { eyebrow: "TEAM REVIEWS", title: "Team reviews", description: "Evaluate your direct reports and keep track of your own review." },
  "review-management": { eyebrow: "REVIEW MANAGEMENT", title: "Review management", description: "Set up cycles, monitor evaluations, calibrate fairly, and release results." },
};

const managerPageContent: Record<WorkspaceSection, { eyebrow: string; title: string; description: string }> = {
  dashboard: { eyebrow: "DEPARTMENT OVERVIEW", title: "Your team, in focus.", description: "Track headcount, performance, attendance, and review progress for your department." },
  employees: { eyebrow: "TEAM DIRECTORY", title: "Your department roster.", description: "Review the people in the department you lead." },
  cycles: { eyebrow: "REVIEW CADENCE", title: "Your review timeline.", description: "Follow the review windows that shape your team's feedback." },
  assessments: { eyebrow: "TEAM REVIEWS", title: "Your department's feedback.", description: "See the reviews recorded for the people in your department." },
  reviews: { eyebrow: "TEAM REVIEWS", title: "Guide your team through reviews.", description: "Complete manager reviews, track completion, and support fair calibration." },
  "my-reviews": { eyebrow: "MY REVIEWS", title: "My reviews", description: "See what to do now, submit your self-review, and track your final result." },
  "team-reviews": { eyebrow: "TEAM REVIEWS", title: "Team reviews", description: "Evaluate your direct reports and keep track of your own review." },
  "review-management": { eyebrow: "REVIEW MANAGEMENT", title: "Review management", description: "Set up cycles, monitor evaluations, calibrate fairly, and release results." },
};

// API fetcher. A 401/403 is a real authorization failure and must surface to
// the user instead of silently rendering an empty workspace.
async function fetchCollection<T>(url: string, key: string): Promise<T[]> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `We couldn't load ${key}.`);
  }
  const data = await response.json();
  return (data[key] ?? []) as T[];
}

async function loadWorkspaceData(): Promise<WorkspaceData> {
  const [employees, cycles, assessments] = await Promise.all([
    fetchCollection<Employee>('/api/workspace?type=employees', 'employees'),
    fetchCollection<Cycle>('/api/workspace?type=cycles', 'cycles'),
    fetchCollection<Assessment>('/api/workspace?type=assessments', 'assessments'),
  ]);
  return { employees, cycles, assessments };
}

type ApiErrorPayload = { error?: string };

async function apiCall(action: string, data: Record<string, unknown>) {
  const response = await fetch('/api/workspace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, data }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => ({ error: 'Request failed' }))) as ApiErrorPayload;
    throw new Error(err.error || 'Request failed');
  }
  return response.json();
}

async function apiUpdate(type: string, id: string, data: Record<string, unknown>) {
  const response = await fetch('/api/workspace', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, id, ...data }),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => ({ error: 'Request failed' }))) as ApiErrorPayload;
    throw new Error(err.error || 'Request failed');
  }
  return response.json();
}

async function apiDelete(type: string, id: string) {
  const response = await fetch(`/api/workspace?type=${type}&id=${id}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error || 'Request failed');
  }
  return response.json();
}

const DATE_FORMATTER = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return "—";

  // Normalize to a Date object
  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else {
    const raw = String(value).trim();
    if (!raw) return "—";

    // Handle date-only strings (YYYY-MM-DD) without UTC/local day-shift:
    // anchor them at noon UTC so they render as the intended calendar day.
    // Full ISO timestamps keep their own timezone information intact.
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      date = new Date(`${raw}T12:00:00Z`);
    } else {
      date = new Date(raw);
    }
  }

  if (Number.isNaN(date.getTime())) return "—";

  return DATE_FORMATTER.format(date);
}

function scoreTone(score: number) { return score >= 80 ? "score-high" : score >= 60 ? "score-mid" : "score-low"; }

function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase(); }

export function WorkspaceView({ section }: { section: WorkspaceSection }) {
  const userId = useWorkspaceUserId();
  const role = useWorkspaceRole();
  const router = useRouter();
  const canManageData = role === "admin" || role === "hr";
  const { data, error, isLoading, mutate } = useSWR<WorkspaceData>(userId ? ["workpulse-workspace", userId, role] : null, loadWorkspaceData, { revalidateOnFocus: false });
  const [query, setQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [employeeSort, setEmployeeSort] = useState<"employee_id" | "name" | "recent">("employee_id");
  const [employeePage, setEmployeePage] = useState(1);
  const [employeeEditor, setEmployeeEditor] = useState<Employee | null | false>(false);
  const [cycleEditor, setCycleEditor] = useState(false);
  const [assessmentEditor, setAssessmentEditor] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const content = role === "employee"
    ? employeePageContent[section]
    : role === "manager"
      ? managerPageContent[section]
      : pageContent[section];

  function requestRemoveEmployee(employee: Employee) {
    setConfirmation({
      title: `Remove ${employee.full_name}?`,
      description: "This removes the employee profile and its linked review records. This action cannot be undone.",
      confirmLabel: "Remove employee",
      onConfirm: () => removeEmployee(employee),
    });
  }

  function requestRemoveCycle(cycle: Cycle) {
    setConfirmation({
      title: `Delete "${cycle.name}"?`,
      description: "This deletes the review cycle and its assessments. This action cannot be undone.",
      confirmLabel: "Delete cycle",
      onConfirm: () => removeCycle(cycle),
    });
  }

  async function confirmAction() {
    const action = confirmation?.onConfirm;
    if (!action) return;
    setConfirmation(null);
    await action();
  }

  async function saveEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      employee_code: String(form.get("employee_code")).trim(),
      full_name: String(form.get("full_name")).trim(),
      email: String(form.get("email")).trim(),
      department: String(form.get("department")).trim(),
      job_title: String(form.get("job_title")).trim(),
      status: String(form.get("status") ?? "Active"),
      hire_date: String(form.get("hire_date")),
    };

    try {
      if (employeeEditor) {
        await apiUpdate('employee', employeeEditor.id, values);
        setNotice({ tone: "success", message: "Employee details updated." });
      } else {
        await apiCall('create-employee', values);
        setNotice({ tone: "success", message: "Employee added to your workspace." });
        setEmployeePage(1);
      }
      await mutate();
      await router.refresh();
      setEmployeeEditor(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setNotice({
        tone: "error",
        message: message.includes("already exists")
          ? "That employee ID, name, or email is already in use."
          : message || "We couldn't save this employee. Check the details and try again.",
      });
    }
  }

  async function removeEmployee(employee: Employee) {
    try {
      await apiDelete('employee', employee.id);
      await mutate();
      await router.refresh();
      setNotice({ tone: "success", message: "Employee removed." });
    } catch {
      setNotice({
        tone: "error",
        message: `We couldn't remove ${employee.full_name}. Their review records may still be linked.`,
      });
    }
  }

  async function saveCycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      name: String(form.get("name")).trim(),
      starts_on: String(form.get("starts_on")),
      ends_on: String(form.get("ends_on")),
      status: String(form.get("status")),
    };

    if (values.ends_on < values.starts_on) {
      setNotice({ tone: "error", message: "The end date must be on or after the start date." });
      return;
    }

    try {
      await apiCall('create-cycle', values);
      await mutate();
      setCycleEditor(false);
      setNotice({ tone: "success", message: "Review cycle created." });
    } catch {
      setNotice({
        tone: "error",
        message: "We couldn't create the review cycle. Please check the name and dates.",
      });
    }
  }

  async function updateCycleStatus(cycle: Cycle, status: Cycle["status"]) {
    try {
      await apiUpdate('cycle', cycle.id, { status });
      await mutate();
      setNotice({ tone: "success", message: `Cycle marked ${status.toLowerCase()}.` });
    } catch {
      setNotice({
        tone: "error",
        message: `We couldn't change the status of "${cycle.name}". Please try again.`,
      });
    }
  }

  async function removeCycle(cycle: Cycle) {
    try {
      await apiDelete('cycle', cycle.id);
      await mutate();
      setNotice({ tone: "success", message: "Review cycle deleted." });
    } catch {
      setNotice({
        tone: "error",
        message: `We couldn't delete "${cycle.name}". It may have assessments attached.`,
      });
    }
  }

  async function saveAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      employee_id: String(form.get("employee_id")),
      cycle_id: String(form.get("cycle_id")),
      reviewer: String(form.get("reviewer")).trim(),
      overall_score: Number(form.get("overall_score")),
      feedback: String(form.get("feedback")).trim(),
    };

    try {
      await apiCall('create-assessment', values);
      await mutate();
      setAssessmentEditor(false);
      setNotice({ tone: "success", message: "Assessment saved." });
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error && error.message
          ? error.message
          : "We couldn't save this review. Check the score and feedback, then try again.",
      });
    }
  }

  const employees = data?.employees ?? EMPTY_EMPLOYEES;
  const cycles = data?.cycles ?? EMPTY_CYCLES;
  const assessments = data?.assessments ?? EMPTY_ASSESSMENTS;
  const departments = useMemo(
    () => [...new Set(employees.map((employee) => employee.department).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [employees]
  );
  const filteredEmployees = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return employees
      .filter((employee) =>
        (departmentFilter === "all" || employee.department === departmentFilter) &&
        (statusFilter === "all" || employee.status === statusFilter) &&
        (!search || `${employee.full_name} ${employee.employee_code} ${employee.email} ${employee.department} ${employee.job_title}`.toLocaleLowerCase().includes(search))
      )
      .sort((a, b) => {
        if (employeeSort === "name") return a.full_name.localeCompare(b.full_name, "en", { sensitivity: "base" });
        if (employeeSort === "recent") return (b.created_at ?? "").localeCompare(a.created_at ?? "");
        return a.employee_code.localeCompare(b.employee_code, "en", { numeric: true, sensitivity: "base" });
      });
  }, [employees, query, departmentFilter, statusFilter, employeeSort]);
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filteredEmployees.length / pageSize));
  const currentPage = Math.min(employeePage, pageCount);
  const visibleEmployees = filteredEmployees.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const activeEmployeeCount = employees.filter((employee) => employee.status === "Active").length;
  const employeeMap = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const cycleMap = useMemo(() => new Map(cycles.map((cycle) => [cycle.id, cycle])), [cycles]);
  const averageScore = data?.performanceSummary
    ? data.performanceSummary.averageScore
    : (assessments.length ? Math.round(assessments.reduce((sum, item) => sum + Number(item.overall_score), 0) / assessments.length) : null);
  const reviewCount = data?.performanceSummary?.reviewCount ?? assessments.length;

  return (
    <>
      {!(section === "dashboard" && (role === "admin" || role === "super_admin" || role === "hr" || role === "manager")) && !["my-reviews","team-reviews","review-management","reviews","cycles","assessments"].includes(section) && (
      <section className="page-heading">
        <div><p className="eyebrow">{content.eyebrow}</p><h1>{content.title}</h1><p>{content.description}</p></div>
        {canManageData && section !== "dashboard" && <button type="button" className="button button-primary" disabled={section === "employees" && employees.length >= EMPLOYEE_ROSTER_LIMIT} title={section === "employees" && employees.length >= EMPLOYEE_ROSTER_LIMIT ? "The employee roster is at its 399-person limit." : undefined} onClick={() => section === "employees" ? setEmployeeEditor(null) : section === "cycles" ? setCycleEditor(true) : setAssessmentEditor(true)}><Plus size={17} aria-hidden="true" />{section === "employees" ? "Add employee" : section === "cycles" ? "New review cycle" : "New assessment"}</button>}
      </section>
      )}

      {notice && (
        <div
          className={`inline-notice inline-notice-${notice.tone}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.tone === "success" ? <Check size={16} aria-hidden="true" /> : <AlertCircle size={16} aria-hidden="true" />}
          <span>{notice.message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}>
            <X size={15} />
          </button>
        </div>
      )}
      {error && <div className="data-error" role="alert"><strong>Your workspace couldn&apos;t load.</strong><span>Check your connection and try again.</span><button className="button button-outline button-sm" type="button" onClick={() => mutate()}>Retry</button></div>}
      {isLoading && !data ? <div className="loading-panel" role="status">Loading your workspace…</div> : (
        <>
          {section === "dashboard" && (
            role === "manager" ? <ManagerDashboard /> :
            role === "hr" ? <HrDashboard /> :
            (role === "admin" || role === "super_admin") ? <AdminDashboard /> :
            <Dashboard canManage={canManageData} employees={employees} cycles={cycles} assessments={assessments} averageScore={averageScore} reviewCount={reviewCount} employeeMap={employeeMap} cycleMap={cycleMap} />
          )}
          {section === "employees" && <>
            {canManageData && employeeEditor !== false && <EmployeeEditor employee={employeeEditor || undefined} onCancel={() => setEmployeeEditor(false)} onSubmit={saveEmployee} />}
            <section className="employee-summary" aria-label="Employee roster summary">
              <article className="employee-summary-card"><span>Total roster</span><strong>{employees.length}</strong><small>Maximum 399 employees</small></article>
              <article className="employee-summary-card"><span>Active</span><strong>{activeEmployeeCount}</strong><small>{employees.length ? Math.round((activeEmployeeCount / employees.length) * 100) : 0}% of roster</small></article>
              <article className="employee-summary-card"><span>Departments</span><strong>{departments.length}</strong><small>Across the current roster</small></article>
            </section>
            <section className="panel">
              <div className="panel-toolbar employee-directory-heading"><div><h2>Team directory</h2><p>{filteredEmployees.length} shown of {employees.length} employees</p></div></div>
              <div className="employee-controls">
                <label className="directory-filter"><span>Department</span><select value={departmentFilter} onChange={(event) => { setDepartmentFilter(event.target.value); setEmployeePage(1); }}><option value="all">All departments</option>{departments.map((department) => <option key={department} value={department}>{department}</option>)}</select></label>
                <label className="directory-filter"><span>Status</span><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setEmployeePage(1); }}><option value="all">All statuses</option><option value="Active">Active</option><option value="On leave">On leave</option><option value="Inactive">Inactive</option></select></label>
                <label className="directory-filter"><span>Sort by</span><select value={employeeSort} onChange={(event) => { setEmployeeSort(event.target.value as typeof employeeSort); setEmployeePage(1); }}><option value="employee_id">Employee ID (A-Z)</option><option value="name">Name (A-Z)</option><option value="recent">Recently added</option></select></label>
                <label className="search-field employee-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search employees by name, ID, email, department, or role</span><input value={query} onChange={(event) => { setQuery(event.target.value); setEmployeePage(1); }} placeholder="Search name, ID, email, role" /></label>
                {(query || departmentFilter !== "all" || statusFilter !== "all") && <button type="button" className="button button-outline button-sm employee-clear-filters" onClick={() => { setQuery(""); setDepartmentFilter("all"); setStatusFilter("all"); setEmployeePage(1); }}>Clear filters</button>}
              </div>
              {visibleEmployees.length ? <>
                <div className="table-wrap"><table><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>ROLE</th><th>STATUS</th><th>AVG SCORE</th><th>START DATE</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{visibleEmployees.map((employee) => <tr key={employee.id}><td data-label="Employee"><div className="person-cell"><span className="person-avatar">{initials(employee.full_name)}</span><span><strong>{employee.full_name}</strong><small>{employee.employee_code} · {employee.email || "Email not provided"}</small></span></div></td><td data-label="Department">{employee.department || "Department not set"}</td><td data-label="Role">{employee.job_title || "Team Member"}</td><td data-label="Status"><span className={`status-pill ${employee.status === "Active" ? "status-active" : employee.status === "On leave" ? "status-pending" : "status-muted"}`}><i />{employee.status}</span></td><td data-label="Avg score">{employee.average_score == null ? <span className="muted">— No reviews yet</span> : <span className={`score-value ${scoreTone(Number(employee.average_score))}`}>{Number(employee.average_score).toFixed(1)} <small className="muted">({employee.review_count ?? 0})</small></span>}</td><td data-label="Start date">{employee.hire_date ? formatDate(employee.hire_date) : "Date not provided"}</td><td data-label="Actions">{canManageData && <div className="row-actions"><button className="icon-button" type="button" title={`Edit ${employee.full_name}`} aria-label={`Edit ${employee.full_name}`} onClick={() => setEmployeeEditor(employee)}><Pencil size={15} /></button><button className="icon-button icon-danger" type="button" title={`Delete ${employee.full_name}`} aria-label={`Delete ${employee.full_name}`} onClick={() => requestRemoveEmployee(employee)}><Trash2 size={15} /></button></div>}</td></tr>)}</tbody></table></div>
                <div className="employee-pagination"><span>Showing {(currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, filteredEmployees.length)} of {filteredEmployees.length}</span><div><button type="button" className="button button-outline button-sm" disabled={currentPage <= 1} onClick={() => setEmployeePage(currentPage - 1)}>Previous</button><span>Page {currentPage} of {pageCount}</span><button type="button" className="button button-outline button-sm" disabled={currentPage >= pageCount} onClick={() => setEmployeePage(currentPage + 1)}>Next</button></div></div>
              </> : <EmptyState title={employees.length ? "No employees match these filters" : "Your directory starts here"} copy={employees.length ? "Try a different search or clear the selected filters." : "Add your first employee to bring your team into focus."} action={!employees.length && canManageData ? <button type="button" className="button button-primary button-sm" onClick={() => setEmployeeEditor(null)}><Plus size={15} />Add employee</button> : undefined} />}
            </section>
          </>}
          {["cycles", "assessments", "reviews", "my-reviews", "team-reviews", "review-management"].includes(section) && (
            <ReviewWorkspace section={section} cycles={cycles} employees={employees} assessments={assessments} employeeMap={employeeMap} cycleMap={cycleMap} />
          )}
        </>
      )}
      {confirmation && (
        <div className="confirm-backdrop" onClick={() => setConfirmation(null)}>
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-description"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") setConfirmation(null);
            }}
          >
            <h2 id="confirm-title">{confirmation.title}</h2>
            <p id="confirm-description">{confirmation.description}</p>
            <div className="confirm-actions">
              <button type="button" className="button button-outline" autoFocus onClick={() => setConfirmation(null)}>
                Cancel
              </button>
              <button type="button" className="button button-danger" onClick={confirmAction}>
                {confirmation.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Dashboard({ canManage, employees, cycles, assessments, averageScore, reviewCount, employeeMap, cycleMap }: { canManage: boolean; employees: Employee[]; cycles: Cycle[]; assessments: Assessment[]; averageScore: number | null; reviewCount: number; employeeMap: Map<string, Employee>; cycleMap: Map<string, Cycle> }) {
  const activeEmployees = employees.filter((employee) => employee.status === "Active").length;
  const activeCycles = cycles.filter((cycle) => cycle.status === "Active").length;
  const pendingCount = cycles.filter((cycle) => cycle.status === "Active").reduce((sum, cycle) => sum + employees.filter((employee) => employee.status === "Active" && !assessments.some((assessment) => assessment.employee_id === employee.id && assessment.cycle_id === cycle.id)).length, 0);
  return (
    <>
      <section className="welcome-banner">
        <div className="welcome-copy">
          <span className="welcome-kicker"><Activity size={14} /> {canManage ? "YOUR PEOPLE, IN FOCUS" : "YOUR GROWTH, IN FOCUS"}</span>
          <h2>{canManage ? "Good work starts with a good conversation." : "Your progress deserves a clear view."}</h2>
          <p>{canManage ? "Build a steady rhythm of feedback, recognition, and growth for your team." : "Follow your review cycles and revisit the feedback shared with you."}</p>
          <Link href="/assessments" className="banner-link">{canManage ? "Go to assessments" : "View my feedback"} <ArrowRight size={15} /></Link>
        </div>
        <div className="welcome-art" aria-hidden="true"><span className="welcome-ring ring-one" /><span className="welcome-ring ring-two" /><span className="welcome-ring ring-three" /><div className="welcome-mark">W</div><span className="welcome-spark spark-one" /><span className="welcome-spark spark-two" /></div>
      </section>
      <section className="metric-grid" aria-label="Workspace metrics">
        <MetricCard
          label={canManage ? "Active team members" : "People in your scope"}
          value={String(activeEmployees)}
          foot={canManage ? `${employees.length} total in your directory` : "Your record and direct reports"}
          icon={<Users size={18} />}
          accent="teal"
        />
        <MetricCard label="Average performance" value={averageScore === null ? "—" : `${averageScore}`} foot={averageScore === null ? "No reviews recorded yet" : `${reviewCount} reviews inform this score`} icon={<Activity size={18} />} accent="navy" score={averageScore} />
        <MetricCard label="Open review cycles" value={String(activeCycles)} foot={cycles.length ? `${cycles.length} cycles set up` : "No cycles yet"} icon={<CalendarDays size={18} />} accent="amber" />
        <MetricCard label={canManage ? "Reviews to complete" : "Reviews recorded"} value={String(canManage ? pendingCount : assessments.length)} foot={canManage ? (pendingCount ? "Based on active team members" : "You're all caught up") : "Your feedback history"} icon={<ClipboardCheck size={18} />} accent="plum" />
      </section>
      <div className="dashboard-grid">
        <section className="panel dashboard-panel"><div className="panel-toolbar"><div><h2>Review cycles</h2><p>{canManage ? "Your team's review cadence" : "The cycles that include you"}</p></div><Link className="text-link" href="/cycles">All cycles <ArrowRight size={15} /></Link></div>
          {cycles.length ? <div className="cycle-list cycle-list-compact">{cycles.slice(0, 4).map((cycle) => <div className="cycle-row" key={cycle.id}><div className="cycle-icon"><CalendarDays size={17} /></div><div className="cycle-info"><h3>{cycle.name}</h3><p>{formatDate(cycle.starts_on)} — {formatDate(cycle.ends_on)}</p></div><span className={`status-pill ${cycle.status === "Active" ? "status-active" : cycle.status === "Draft" ? "status-pending" : "status-muted"}`}><i />{cycle.status}</span></div>)}</div> : <EmptyState title="No review cycles yet" copy={canManage ? "Create a review window to get started." : "Your HR partner will add review cycles here."} action={canManage ? <Link href="/cycles" className="text-link">Create a cycle <ArrowRight size={15} /></Link> : undefined} />}
        </section>
        <section className="panel dashboard-panel"><div className="panel-toolbar"><div><h2>Latest feedback</h2><p>{canManage ? "Recent employee assessments" : "Your recent assessments"}</p></div><Link className="text-link" href="/assessments">View history <ArrowRight size={15} /></Link></div>
          {assessments.length ? <div className="feedback-list">{assessments.slice(0, 4).map((assessment) => { const employee = employeeMap.get(assessment.employee_id); return <div className="feedback-item" key={assessment.id}><span className="person-avatar">{initials(employee?.full_name ?? "Unknown")}</span><div className="feedback-copy"><strong>{employee?.full_name ?? "Employee removed"}</strong><span>{cycleMap.get(assessment.cycle_id)?.name ?? "Review cycle"}  · {formatDate(assessment.created_at)}</span></div><span className={`score-chip ${scoreTone(Number(assessment.overall_score))}`}>{Number(assessment.overall_score).toFixed(0)}</span></div>; })}</div> : <EmptyState title="No feedback yet" copy={canManage ? "Assessments you record will show up here." : "Your reviews will appear here when they're ready."} action={canManage ? <Link href="/assessments" className="text-link">Write a review <ArrowRight size={15} /></Link> : undefined} />}
        </section>
      </div>
      {canManage && (
        <section className="quick-actions"><div><p className="eyebrow">KEEP THE MOMENTUM</p><h2>What would you like to work on?</h2></div><Link className="quick-action" href="/employees"><span className="quick-action-icon"><Users size={18} /></span><span><strong>Grow your directory</strong><small>Add or update people details</small></span><ArrowUpRight size={16} /></Link><Link className="quick-action" href="/assessments"><span className="quick-action-icon quick-action-purple"><CirclePlus size={18} /></span><span><strong>Record feedback</strong><small>Capture a thoughtful review</small></span><ArrowUpRight size={16} /></Link></section>
      )}
    </>
  );
}

function MetricCard({ label, value, foot, icon, accent, score }: { label: string; value: string; foot: string; icon: React.ReactNode; accent: string; score?: number | null }) {
  return <article className={`metric-card metric-${accent}`}><div className="metric-top"><span>{label}</span><span className="metric-icon">{icon}</span></div><div className="metric-value-row"><strong>{value}</strong>{score !== undefined && score !== null && <span className={`metric-trend ${scoreTone(score)}`}>{score >= 80 ? "Strong" : score >= 60 ? "Steady" : "Focus"}</span>}</div><p>{foot}</p></article>;
}

function EmptyState({ title, copy, action }: { title: string; copy: string; action?: React.ReactNode }) {
  return <div className="empty-state"><span className="empty-state-icon"><Clock3 size={19} /></span><h3>{title}</h3><p>{copy}</p>{action && <div className="empty-state-action">{action}</div>}</div>;
}

const DEPARTMENTS = [
  "Engineering",
  "Product Management",
  "Design",
  "Operations",
  "Finance",
  "Customer Support",
  "People & Culture (HR)",
  "Sales",
  "Marketing",
] as const;

const JOB_TITLES_BY_DEPARTMENT: Record<string, string[]> = {
  Engineering: ["Software Engineer", "Senior Engineer", "Engineering Manager", "QA Engineer", "DevOps Engineer"],
  "Product Management": ["Product Manager", "Senior Product Manager", "Product Analyst"],
  Design: ["UI/UX Designer", "Product Designer", "Design Lead"],
  Operations: ["Operations Executive", "Operations Manager", "Operations Analyst"],
  Finance: ["Finance Analyst", "Accountant", "Finance Manager"],
  "Customer Support": ["Support Specialist", "Customer Success Manager", "Support Lead"],
  "People & Culture (HR)": ["HR Partner", "HR Coordinator", "Recruiter", "People Operations Manager"],
  Sales: ["Sales Executive", "Account Executive", "Sales Manager"],
  Marketing: ["Marketing Specialist", "Marketing Manager", "Growth Manager"],
};

const ALL_JOB_TITLES = Array.from(new Set(Object.values(JOB_TITLES_BY_DEPARTMENT).flat()));

function EmployeeEditor({ employee, onCancel, onSubmit }: { employee?: Employee; onCancel: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const initialDepartment = employee?.department ?? "";
  const initialJobTitle = employee?.job_title ?? "";
  const initialDeptIsCustom = !!initialDepartment && !DEPARTMENTS.includes(initialDepartment as (typeof DEPARTMENTS)[number]);
  const initialTitleOptions = initialDeptIsCustom
    ? ALL_JOB_TITLES
    : (JOB_TITLES_BY_DEPARTMENT[initialDepartment] ?? ALL_JOB_TITLES);
  const initialTitleIsCustom = !!initialJobTitle && !initialTitleOptions.includes(initialJobTitle);

  const [departmentChoice, setDepartmentChoice] = useState(initialDeptIsCustom ? "__other__" : initialDepartment);
  const [customDepartment, setCustomDepartment] = useState(initialDeptIsCustom ? initialDepartment : "");
  const [jobTitleChoice, setJobTitleChoice] = useState(initialTitleIsCustom ? "__other__" : initialJobTitle);
  const [customJobTitle, setCustomJobTitle] = useState(initialTitleIsCustom ? initialJobTitle : "");

  const selectedDepartment = departmentChoice === "__other__" ? customDepartment : departmentChoice;
  const titleOptions = departmentChoice === "__other__" || !departmentChoice
    ? ALL_JOB_TITLES
    : (JOB_TITLES_BY_DEPARTMENT[departmentChoice] ?? ALL_JOB_TITLES);

  function onDepartmentChange(value: string) {
    setDepartmentChoice(value);
    if (value !== "__other__") {
      setCustomDepartment("");
      const nextOptions = JOB_TITLES_BY_DEPARTMENT[value] ?? ALL_JOB_TITLES;
      if (jobTitleChoice && jobTitleChoice !== "__other__" && !nextOptions.includes(jobTitleChoice)) {
        setJobTitleChoice("");
      }
    }
  }

  return (
    <section className="panel editor-panel">
      <div className="panel-toolbar">
        <div>
          <p className="eyebrow">TEAM DIRECTORY</p>
          <h2>{employee ? "Update employee" : "Add an employee"}</h2>
          <p>Keep the details clear and current.</p>
        </div>
        <button className="icon-button" type="button" aria-label="Close form" onClick={onCancel}><X size={18} /></button>
      </div>
      <form className="data-form" onSubmit={onSubmit}>
        <label className="field"><span>Full name</span><input name="full_name" defaultValue={employee?.full_name} required maxLength={120} placeholder="Jordan Lee" /></label>
        <label className="field"><span>Employee ID</span><input name="employee_code" defaultValue={employee?.employee_code} required maxLength={32} placeholder="WP-1042" /></label>
        <label className="field"><span>Work email</span><input type="email" name="email" defaultValue={employee?.email} required maxLength={254} placeholder="jordan@company.com" /></label>
        <label className="field">
          <span>Department</span>
          <select value={departmentChoice} onChange={(e) => onDepartmentChange(e.target.value)} required>
            <option value="" disabled>Select a department</option>
            {DEPARTMENTS.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
            <option value="__other__">Other</option>
          </select>
          <input type="hidden" name="department" value={selectedDepartment} />
        </label>
        {departmentChoice === "__other__" && (
          <label className="field">
            <span>Custom department</span>
            <input value={customDepartment} onChange={(e) => setCustomDepartment(e.target.value)} required maxLength={100} placeholder="Department name" />
          </label>
        )}
        <label className="field">
          <span>Job title</span>
          <select value={jobTitleChoice} onChange={(e) => setJobTitleChoice(e.target.value)} required>
            <option value="" disabled>Select a job title</option>
            {titleOptions.map((title) => <option key={title} value={title}>{title}</option>)}
            <option value="__other__">Other</option>
          </select>
          <input type="hidden" name="job_title" value={jobTitleChoice === "__other__" ? customJobTitle : jobTitleChoice} />
        </label>
        {jobTitleChoice === "__other__" && (
          <label className="field">
            <span>Custom job title</span>
            <input value={customJobTitle} onChange={(e) => setCustomJobTitle(e.target.value)} required maxLength={100} placeholder="Job title" />
          </label>
        )}
        <label className="field"><span>Start date</span><input name="hire_date" type="date" defaultValue={employee?.hire_date ?? new Date().toISOString().slice(0, 10)} required /></label>
        {employee && (
          <label className="field"><span>Employment status</span><select name="status" defaultValue={employee.status}><option>Active</option><option>On leave</option><option>Inactive</option></select></label>
        )}
        <div className="form-actions">
          <button className="button button-outline" type="button" onClick={onCancel}>Cancel</button>
          <button className="button button-primary" type="submit">{employee ? "Save changes" : "Add employee"}<ArrowRight size={16} /></button>
        </div>
      </form>
    </section>
  );
}

function CycleEditor({ onCancel, onSubmit }: { onCancel: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <section className="panel editor-panel"><div className="panel-toolbar"><div><p className="eyebrow">REVIEW CADENCE</p><h2>Create a review cycle</h2><p>Set the dates and status for this round of feedback.</p></div><button className="icon-button" type="button" aria-label="Close form" onClick={onCancel}><X size={18} /></button></div><form className="data-form" onSubmit={onSubmit}><label className="field field-wide"><span>Cycle name</span><input name="name" maxLength={120} required placeholder="FY2026  · Mid-year review" /></label><label className="field"><span>Starts on</span><input name="starts_on" type="date" required /></label><label className="field"><span>Ends on</span><input name="ends_on" type="date" required /></label><label className="field"><span>Initial status</span><select name="status" defaultValue="Draft"><option>Draft</option><option>Active</option></select></label><div className="form-actions"><button className="button button-outline" type="button" onClick={onCancel}>Cancel</button><button className="button button-primary" type="submit">Create cycle<ArrowRight size={16} /></button></div></form></section>;
}

function AssessmentEditor({ employees, cycles, onCancel, onSubmit }: { employees: Employee[]; cycles: Cycle[]; onCancel: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return (
    <section className="panel editor-panel">
      <div className="panel-toolbar">
        <div>
          <p className="eyebrow">REVIEW RECORD</p>
          <h2>Write an assessment</h2>
          <p>Keep feedback specific, constructive, and human.</p>
        </div>
        <button className="icon-button" type="button" aria-label="Close form" onClick={onCancel}>
          <X size={18} />
        </button>
      </div>
      {employees.length && cycles.length ? (
        <form className="data-form" onSubmit={onSubmit}>
          <label className="field field-wide">
            <span>Employee</span>
            <select name="employee_id" required defaultValue="">
              <option value="" disabled>Select an employee</option>
              {employees.filter((employee) => employee.status === "Active").map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.full_name}  · {employee.employee_code}
                </option>
              ))}
            </select>
          </label>
          <label className="field field-wide">
            <span>Review cycle</span>
            <select name="cycle_id" required defaultValue="">
              <option value="" disabled>Select a review cycle</option>
              {cycles.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>{cycle.name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Reviewer</span>
            <input name="reviewer" maxLength={120} required placeholder="Your name" />
          </label>
          <label className="field">
            <span>Overall score (0–100)</span>
            <input name="overall_score" type="number" min="0" max="100" step="0.1" required placeholder="78" />
          </label>
          <label className="field field-wide">
            <span>Feedback</span>
            <textarea name="feedback" rows={4} maxLength={3000} placeholder="What went well? Where can they grow?" />
          </label>
          <div className="form-actions">
            <button className="button button-outline" type="button" onClick={onCancel}>Cancel</button>
            <button className="button button-primary" type="submit">Save assessment<ArrowRight size={16} /></button>
          </div>
        </form>
      ) : (
        <EmptyState
          title="A little setup first"
          copy={employees.length ? "Create an active review cycle before writing an assessment." : "Add an employee before you can create an assessment."}
          action={
            <Link className="button button-outline button-sm" href={employees.length ? "/cycles" : "/employees"}>
              {employees.length ? "Set up a review cycle" : "Add your first employee"}
              <ArrowRight size={15} />
            </Link>
          }
        />
      )}
    </section>
  );
}


