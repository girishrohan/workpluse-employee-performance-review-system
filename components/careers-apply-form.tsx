"use client";

import { useState } from "react";
import { Send, Upload } from "lucide-react";

const DEPARTMENTS = ["Engineering", "Design", "Product", "Operations", "HR", "Marketing", "Sales", "Finance", "Customer Support"];

export function CareersApplyForm() {
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const form = new FormData(e.currentTarget);
      const res = await fetch("/api/recruitment/apply", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not submit application.");
      setOk(true);
      (e.target as HTMLFormElement).reset();
      setFileName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit application.");
    } finally {
      setBusy(false);
    }
  }

  if (ok) {
    return (
      <div className="panel" style={{ padding: 28 }}>
        <h2>Application submitted</h2>
        <p style={{ marginTop: 8, color: "#667085" }}>
          Thank you for applying. Our HR team will review your CV and reach out to you by email if your profile is shortlisted.
        </p>
        <button className="button button-outline" style={{ marginTop: 16 }} onClick={() => setOk(false)}>Submit another application</button>
      </div>
    );
  }

  return (
    <form className="panel" onSubmit={onSubmit} style={{ padding: 24 }}>
      <div className="form-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 14 }}>
        <label className="field"><span>Full name *</span><input name="full_name" required placeholder="Your full name" /></label>
        <label className="field"><span>Email (Gmail) *</span><input name="email" type="email" required placeholder="you@gmail.com" /></label>
        <label className="field"><span>Phone number *</span><input name="phone" required placeholder="+91..." /></label>
        <label className="field"><span>Preferred department *</span>
          <select name="preferred_department" required defaultValue="">
            <option value="" disabled>Select department</option>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label className="field"><span>Preferred role *</span><input name="preferred_role" required placeholder="e.g. Frontend Developer, HR Intern" /></label>
        <label className="field"><span>Qualification</span><input name="qualification" placeholder="e.g. B.Tech CSE" /></label>
        <label className="field"><span>Graduation year</span><input name="graduation_year" placeholder="e.g. 2025" /></label>
        <label className="field"><span>Portfolio / LinkedIn</span><input name="portfolio_url" placeholder="https://..." /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}><span>Skills</span><input name="skills" placeholder="React, TypeScript, SQL, Communication..." /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}><span>Cover note</span><textarea name="cover_note" rows={4} placeholder="Tell us why you'd like to join..." /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span>CV / Resume (PDF or DOCX, max 2 MB)</span>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <input name="cv" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setFileName(e.target.files?.[0]?.name || "")} />
          </div>
          {fileName ? <small style={{ color: "#667085" }}><Upload size={12} style={{ verticalAlign: "middle" }} /> {fileName}</small> : null}
        </label>
      </div>

      {error && <div className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}

      <div style={{ marginTop: 16, display: "flex", gap: 10, alignItems: "center" }}>
        <button type="submit" className="button button-primary" disabled={busy}>
          <Send size={16} /> {busy ? "Submitting..." : "Submit application"}
        </button>
        <span style={{ color: "#667085", fontSize: 13 }}>HR will contact you by email.</span>
      </div>
    </form>
  );
}
